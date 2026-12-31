use serde_json::Value;
use std::collections::HashSet;

pub(crate) fn ai_study_image_filenames(value: &Value) -> HashSet<String> {
    fn collect(value: &Value, field: &str, names: &mut HashSet<String>) {
        match value {
            Value::String(filename)
                if matches!(
                    field,
                    "images"
                        | "questionImages"
                        | "explanationImages"
                        | "sourcePageImages"
                        | "linkedSourcePageImages"
                        | "selectedSourcePageImages"
                        | "imageReferences"
                        | "questionImageAssets"
                        | "sourcePageAssets"
                        | "image"
                        | "sourcePageImage"
                        | "renderedImage"
                        | "renderedQuestionPng"
                ) && crate::images::validate_image_filename(filename).is_ok() =>
            {
                names.insert(filename.clone());
            }
            Value::Array(items) => items.iter().for_each(|item| collect(item, field, names)),
            Value::Object(fields) => fields
                .iter()
                .for_each(|(field, item)| collect(item, field, names)),
            _ => {}
        }
    }

    let mut names = HashSet::new();
    collect(value, "", &mut names);
    names
}

fn records(value: &Value) -> bool {
    value
        .as_array()
        .is_some_and(|items| items.iter().all(Value::is_object))
}

fn strings(value: &Value) -> bool {
    value
        .as_array()
        .is_some_and(|items| items.iter().all(Value::is_string))
}

fn safe_shape(value: &Value) -> bool {
    match value {
        Value::Array(items) => items.iter().all(safe_shape),
        Value::Object(fields) => fields.iter().all(|(key, child)| {
            let valid = match key.as_str() {
                "images"
                | "questionImages"
                | "explanationImages"
                | "sourcePageImages"
                | "selectedSourcePageImages"
                | "linkedSourcePageImages"
                | "imageReferences"
                | "questionImageAssets"
                | "sourcePageAssets" => strings(child),
                "questions"
                | "structuredQuestions"
                | "figures"
                | "solutionFigures"
                | "learningBlocks"
                | "explanationParts"
                | "questionSourceCrops"
                | "questionSolutionHotspots"
                | "contentSegments"
                | "groups"
                | "assets"
                | "preparedEntries"
                | "contexts"
                | "materials"
                | "conversations"
                | "drafts" => records(child),
                "questionContentSegments" => child
                    .as_object()
                    .is_some_and(|map| map.values().all(records)),
                "questionSnapshot" | "entry" | "commitAttempt" | "assetSession" => {
                    child.is_object()
                }
                "image"
                | "filename"
                | "stagedFilename"
                | "sourcePageImage"
                | "renderedQuestionPng" => child.is_null() || child.is_string(),
                "sourceToSaved" | "sourceToStaged" => child
                    .as_object()
                    .is_some_and(|map| map.values().all(Value::is_string)),
                _ => true,
            };
            valid && safe_shape(child)
        }),
        _ => true,
    }
}

/// Image deletion must validate raw documents before any normalization or filtering.
pub(crate) fn validate_reference_document(value: &Value, name: &str) -> Result<(), String> {
    let valid = match name {
        "ai-study.json" => {
            fn materials(value: &Value) -> bool {
                records(value)
                    && value.as_array().unwrap().iter().all(|m| {
                        m["snapshot"].is_object()
                            && strings(&m["snapshot"]["questionImages"])
                            && records(&m["snapshot"]["figures"])
                            && safe_shape(&m["snapshot"])
                    })
            }
            fn proposal(value: &Value) -> bool {
                value.is_null()
                    || (records(&value["questions"])
                        && value["questions"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .all(|q| q["snapshot"].is_object() && safe_shape(&q["snapshot"])))
            }
            value["version"].as_u64() == Some(1)
                && records(&value["conversations"])
                && value["conversations"].as_array().unwrap().iter().all(|c| {
                    materials(&c["materials"])
                        && proposal(&c["proposal"])
                        && (c.get("contexts").is_none()
                            || (records(&c["contexts"])
                                && c["contexts"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .all(|ctx| materials(&ctx["materials"]))))
                })
                && (value.get("drafts").is_none()
                    || (records(&value["drafts"])
                        && value["drafts"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .all(|d| materials(&d["materials"]) && proposal(&d["proposal"]))))
        }
        "entries.json" => records(if value.is_array() {
            value
        } else {
            &value["entries"]
        }),
        "exam-sessions.json" | "generated-exams.json" => {
            records(value)
                && value
                    .as_array()
                    .unwrap()
                    .iter()
                    .all(|item| records(&item["questions"]))
        }
        "gpt-solution-drafts.json" => {
            records(value)
                && value.as_array().unwrap().iter().all(|item| {
                    item["questionSnapshot"].is_object()
                        && records(&item["questionSnapshot"]["questions"])
                })
        }
        "pending-deletions.json" => {
            records(value)
                && value
                    .as_array()
                    .unwrap()
                    .iter()
                    .all(|item| strings(&item["imageReferences"]))
        }
        "import-workspace-draft.json" => {
            value.is_null()
                || (value.is_object()
                    && records(&value["assets"])
                    && records(&value["groups"])
                    && value["groups"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .all(|group| records(&group["questions"])))
        }
        _ => value.is_object() || records(value),
    };
    if valid && (name == "ai-study.json" || safe_shape(value)) {
        Ok(())
    } else {
        Err(format!(
            "저장된 이미지 참조({name}) 구조가 올바르지 않습니다."
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ai_study_collects_image_fields_and_ignores_text() {
        let store = serde_json::json!({"conversations": [{
            "title": "title.png",
            "messages": [{"text": "message.png"}],
            "contexts": [{"materials": [{"snapshot": {
                "questionImages": ["question.png"], "figures": [{"original": {"image": "figure.png"}}]
            }}]}]
        }]});
        assert_eq!(
            ai_study_image_filenames(&store),
            HashSet::from(["question.png".into(), "figure.png".into()])
        );
    }
    use serde_json::json;

    #[test]
    fn rejects_parseable_corruption_in_every_reference_store() {
        for (name, value) in [
            (
                "entries.json",
                json!({"entries":[{"questionImages":"lost"}]}),
            ),
            ("exam-sessions.json", json!({"broken":"lost array"})),
            (
                "exam-sessions.json",
                json!([{"questions":[{"figures":"lost"}]}]),
            ),
            ("generated-exams.json", json!([{"questions":[null]}])),
            ("gpt-solution-drafts.json", json!([{}])),
            (
                "pending-deletions.json",
                json!([{"imageReferences":"lost"}]),
            ),
            ("import-workspace-draft.json", json!({})),
        ] {
            assert!(validate_reference_document(&value, name).is_err(), "{name}");
        }
    }

    #[test]
    fn accepts_legacy_arrays_and_documented_empty_values() {
        assert!(validate_reference_document(&json!([]), "entries.json").is_ok());
        assert!(validate_reference_document(
            &json!({"schemaVersion":2,"entries":[]}),
            "entries.json"
        )
        .is_ok());
        assert!(validate_reference_document(&Value::Null, "import-workspace-draft.json").is_ok());
        for name in [
            "exam-sessions.json",
            "generated-exams.json",
            "gpt-solution-drafts.json",
            "pending-deletions.json",
        ] {
            assert!(validate_reference_document(&json!([]), name).is_ok());
            assert!(validate_reference_document(&Value::Null, name).is_err());
        }
    }
}
