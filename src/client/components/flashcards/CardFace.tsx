import { memo } from 'react';
import { hasClozeSyntax, parseClozeSegments, type FlashcardCardRecord } from '../../../shared/flashcards';
import { useI18n } from '../../i18n';
import { FormattedText, InlineSpans } from '../FormattedText';
import { VisualRenderer } from '../VisualRenderer';

export type CardFaceContent = Pick<
  FlashcardCardRecord,
  'cardType' | 'front' | 'back' | 'extra' | 'visual' | 'backVisual'
>;

const STEM_CLASS = 'font-sans-text text-[17px] leading-[28px] md:text-[18px] md:leading-[30px] text-ink';

/** Cloze text: `[…]` / `[hint]` outline pills before reveal, a calm green highlight after. */
function ClozeText({ text, revealed }: { text: string; revealed: boolean }) {
  const { t } = useI18n();
  return (
    <div className={`whitespace-pre-wrap break-words ${STEM_CLASS}`}>
      {parseClozeSegments(text).map((seg, i) => {
        if (seg.kind === 'text') return <InlineSpans key={i} text={seg.text} />;
        if (revealed) {
          return (
            <mark
              key={i}
              className="rounded-[6px] bg-mastered-bg px-1 py-px font-medium text-mastered-text [box-decoration-break:clone]"
            >
              <InlineSpans text={seg.text} />
            </mark>
          );
        }
        return (
          <span
            key={i}
            aria-label={seg.hint ? t('flash.clozeHintAria', { hint: seg.hint }) : t('flash.clozeBlankAria')}
            className="mx-0.5 inline-flex min-w-[2.5em] justify-center rounded-[6px] border border-ink px-1.5 font-sans-display text-[0.92em] leading-[1.45] text-ink"
          >
            [{seg.hint || '…'}]
          </span>
        );
      })}
    </div>
  );
}

/**
 * One flashcard's content: front (with optional diagram), then on reveal a hairline and the back.
 * Shared by the review room, the browser inspector and the editor preview.
 */
export const CardFace = memo(function CardFace({
  card,
  revealed,
  compact = false,
}: {
  card: CardFaceContent;
  revealed: boolean;
  compact?: boolean;
}) {
  const isCloze = card.cardType === 'cloze' || hasClozeSyntax(card.front);
  const back = card.back.trim();
  const extra = card.extra.trim();
  const topVisual = revealed && card.visual && card.backVisual ? card.backVisual : card.visual;
  const bottomBackVisual = revealed && !card.visual && card.backVisual ? card.backVisual : undefined;
  const hasBackContent = isCloze ? Boolean(back || extra || bottomBackVisual) : true;

  return (
    <div className="min-w-0">
      {isCloze ? <ClozeText text={card.front} revealed={revealed} /> : <FormattedText text={card.front} />}
      {topVisual && (
        <div className={compact ? 'mt-3.5' : 'mt-5'}>
          <VisualRenderer visual={topVisual} compact={compact} variant="flashcard" />
        </div>
      )}
      {revealed && hasBackContent && (
        <div className="transition-opacity duration-200 ease-[var(--ease-out)] starting:opacity-0 motion-reduce:transition-none">
          <div aria-hidden="true" className={`h-px bg-line ${compact ? 'my-4' : 'my-6'}`} />
          {back &&
            (isCloze ? (
              <FormattedText text={back} variant="boxedRules" />
            ) : (
              <FormattedText text={back} />
            ))}
          {extra && <FormattedText text={extra} variant="explanation" className={back ? 'mt-3.5' : undefined} />}
          {bottomBackVisual && (
            <div className={compact ? 'mt-3.5' : 'mt-4'}>
              <VisualRenderer visual={bottomBackVisual} compact={compact} variant="flashcard" />
            </div>
          )}
        </div>
      )}
    </div>
  );
});
