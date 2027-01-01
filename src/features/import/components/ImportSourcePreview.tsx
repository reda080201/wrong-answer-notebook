import { useState } from "react";
import ImageGallery from "../../../components/ImageGallery";
import { importSourcePreview, type PreviewDraft, type PreviewQuestion } from "../services/importSourcePreview";

export default function ImportSourcePreview({ question, draft, resolveImageUrl }: {
  question: PreviewQuestion; draft: PreviewDraft; resolveImageUrl: (filename: string) => Promise<string>;
}) {
  const [allPagesOpen, setAllPagesOpen] = useState(false);
  const [linkedOpen, setLinkedOpen] = useState(false);
  const { images, ambiguous, regions = [] } = importSourcePreview(question, draft);
  const visible = new Set(regions.map(region => region.image));
  const linked = images.filter(image => !visible.has(image));
  const remaining = [...new Set(draft.sourcePageImages ?? [])].filter(image => !images.includes(image) && !visible.has(image));
  return <div className="import-review-source-content">
    <strong>{question.questionNumber}번 연결된 원본</strong>
    {ambiguous && <p role="status">문항 번호나 파일 연결이 중복되어, 명시적으로 확인된 원본만 표시합니다.</p>}
    {regions.map((region, index) => {
      const label = region.fullPage ? "원본 페이지 전체" : "원본 문항 영역";
      const position = regions.length > 1 ? ` · ${index + 1}/${regions.length}` : "";
      return <div key={region.image}>
        <p className="form-hint">{label}{position}</p>
        <ImageGallery filenames={[region.image]} variant="fill" alt={`${question.questionNumber}번 ${label}${position}`} resolveImageUrl={resolveImageUrl} />
      </div>;
    })}
    {regions.length > 0 && linked.length > 0 && <details onToggle={event => setLinkedOpen(event.currentTarget.open)}>
      <summary>연결된 전체 페이지·그림 보기 ({linked.length}개)</summary>
      {linkedOpen && <ImageGallery filenames={linked} variant="fill" alt="연결된 원본" resolveImageUrl={resolveImageUrl} />}
    </details>}
    {!regions.length && (images.length ? <ImageGallery filenames={images} variant="fill" alt="연결된 원본" resolveImageUrl={resolveImageUrl} /> : <p>연결된 원본이 없습니다. 원본 페이지를 직접 확인하세요.</p>)}
    {!!remaining.length && <details onToggle={event => setAllPagesOpen(event.currentTarget.open)}>
      <summary>다른 원본 페이지 보기 ({remaining.length}개)</summary>
      {allPagesOpen && <ImageGallery filenames={remaining} variant="fill" alt="자료 원본 페이지" resolveImageUrl={resolveImageUrl} />}
    </details>}
  </div>;
}
