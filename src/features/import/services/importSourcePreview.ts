import type { EntryFormData, StructuredQuestion } from "../../../types";
import { normalizeImportImageKey } from "../../../utils/importImageReferences";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";

export type PreviewQuestion = Pick<StructuredQuestion, "questionNumber" | "source" | "figureIds">;
export type PreviewDraft = Partial<Pick<EntryFormData, "sourcePageImages" | "questionImages" | "figures" | "questionSourceCrops">> & {
  structuredQuestions?: Pick<StructuredQuestion, "questionNumber">[];
};

export function linkedQuestionRegions(
  number: string,
  crops: EntryFormData["questionSourceCrops"],
  pages: string[],
) {
  const key = normalizeQuestionNumber(number);
  const seen = new Set<string>();
  return (crops ?? [])
    .filter(crop => key && normalizeQuestionNumber(crop.questionNumber) === key)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .flatMap(crop => {
      if (!crop.image || seen.has(crop.image)) return [];
      seen.add(crop.image);
      const pageImage = crop.sourcePageImage ?? (crop.page ? pages[crop.page - 1] : undefined);
      const fullPage = crop.image === pageImage || pages.includes(crop.image) ||
        (crop.cropRect?.width === 1 && crop.cropRect.height === 1);
      return [{ image: crop.image, pageImage, fullPage }];
    });
}

/** Select explicit original assets only. Number aliases never resolve to the first match. */
export function importSourcePreview(question: PreviewQuestion, draft: PreviewDraft) {
  const pages = draft.sourcePageImages ?? [];
  const number = normalizeQuestionNumber(question.questionNumber);
  const uniqueNumber = (draft.structuredQuestions ?? []).filter(item => normalizeQuestionNumber(item.questionNumber) === number).length === 1;
  const figures = draft.figures ?? [];
  const figureCounts = new Map<string, number>();
  figures.forEach(figure => figureCounts.set(figure.id, (figureCounts.get(figure.id) ?? 0) + 1));
  const linkedFigures = figures.filter(figure =>
    figureCounts.get(figure.id) === 1 &&
    (question.figureIds.includes(figure.id) || (uniqueNumber && normalizeQuestionNumber(figure.questionNumber) === number)),
  );
  const images: string[] = [];
  const regions = uniqueNumber ? linkedQuestionRegions(number, draft.questionSourceCrops, pages) : [];
  for (const region of regions) if (region.pageImage) images.push(region.pageImage);
  const page = question.source?.page;
  if (typeof page === "number" && Number.isInteger(page) && page > 0 && page <= pages.length) images.push(pages[page - 1]);
  const reference = question.source?.reference;
  const available = [...new Set([...pages, ...(draft.questionImages ?? [])])];
  const exact = reference ? available.filter(image => image === reference) : [];
  const matches = exact.length ? exact : reference ? available.filter(image => normalizeImportImageKey(image) === normalizeImportImageKey(reference)) : [];
  if (matches.length === 1) images.push(matches[0]);
  linkedFigures.forEach(figure => {
    if (figure.original?.sourcePageImage) images.push(figure.original.sourcePageImage);
    const original = figure.original?.image ?? (figure.source === "original" && figure.image !== figure.cleaned?.image ? figure.image : undefined);
    if (original) images.push(original);
  });
  return { images: [...new Set(images)], ambiguous: !uniqueNumber || matches.length > 1, ...(regions.length ? { regions } : {}) };
}
