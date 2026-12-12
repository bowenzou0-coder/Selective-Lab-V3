import { memo, Fragment } from 'react';
import {
  parseFormattedBlocks,
  parseInlineSpans,
  parseMathSpans,
  splitSpeakerPrefix,
} from '../promptFormatting';

export type FormattedTextVariant = 'prompt' | 'boxedRules' | 'explanation' | 'prose' | 'writing';

interface FormattedTextProps {
  text: string;
  variant?: FormattedTextVariant;
  className?: string;
}

/** Plain single-line text (e.g. option labels) with unit powers and `^` exponents typeset. */
export const MathText = memo(function MathText({ text }: { text: string }) {
  return (
    <>
      {parseMathSpans(text).map((span, idx) =>
        span.type === 'sup' ? <Superscript key={idx} text={span.text} /> : <Fragment key={idx}>{span.text}</Fragment>
      )}
    </>
  );
});

function Superscript({ text }: { text: string }) {
  return <sup className="text-[0.72em] leading-none align-[0.45em]">{text}</sup>;
}

/** Bold, italic and superscript spans inside one line of text. */
export function InlineSpans({ text }: { text: string }) {
  const spans = parseInlineSpans(text);
  return (
    <>
      {spans.map((span, idx) => {
        if (span.type === 'bold') {
          return (
            <strong key={idx} className="font-semibold text-ink">
              {span.text}
            </strong>
          );
        }
        if (span.type === 'sup') {
          return <Superscript key={idx} text={span.text} />;
        }
        if (span.type === 'italic') {
          return (
            <em key={idx} className="italic">
              {span.text}
            </em>
          );
        }
        return <Fragment key={idx}>{span.text}</Fragment>;
      })}
    </>
  );
}

const VARIANT_CONTAINER_CLASS: Record<FormattedTextVariant, string> = {
  // Question stem: the Text cut at regular weight reads calmer than Display in long word problems.
  prompt: 'space-y-3 font-sans-text text-[17px] leading-[28px] md:text-[18px] md:leading-[30px] font-normal text-ink',
  // Stimulus (rules, scenario): softer ink and tighter size so it never competes with the stem.
  boxedRules: 'space-y-2 font-sans-text text-[16px] leading-[26px] text-ink-soft',
  explanation: 'space-y-2 text-[16px] leading-[26px] text-ink-soft',
  writing: 'space-y-2 font-serif-text text-[16px] sm:text-[17px] leading-[25px] text-ink',
  prose: 'reading-prose space-y-3 text-ink',
};

export const FormattedText = memo(function FormattedText({
  text,
  variant = 'prompt',
  className = '',
}: FormattedTextProps) {
  const blocks = parseFormattedBlocks(text, {
    isBoxedRules: variant === 'boxedRules',
  });

  if (blocks.length === 0) return null;

  const isCompact = variant === 'explanation';
  const bulletDotClass = isCompact
    ? 'w-1 h-1 rounded-full bg-ink-soft/75 mt-[0.62em] shrink-0'
    : 'w-1.5 h-1.5 rounded-full bg-ink/75 mt-[0.62em] shrink-0';
  const markerClass = isCompact
    ? 'font-sans-display font-semibold text-ink tabular-nums shrink-0 min-w-[1.25rem]'
    : 'font-sans-display font-semibold text-ink tabular-nums shrink-0 min-w-[1.5rem]';

  return (
    <div className={`${VARIANT_CONTAINER_CLASS[variant]} ${className}`.trim()}>
      {blocks.map((block, bIdx) => {
        if (block.kind === 'heading') {
          return (
            <div
              key={bIdx}
              className="text-[15px] font-sans-display font-semibold text-ink"
            >
              {block.text}
            </div>
          );
        }

        if (block.kind === 'bullet_list') {
          return (
            <ul key={bIdx} className={isCompact ? 'space-y-1.5 pl-1' : 'space-y-2 pl-1'}>
              {block.items.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span aria-hidden="true" className={bulletDotClass} />
                  <span className="flex-1 min-w-0">
                    <InlineSpans text={item} />
                  </span>
                </li>
              ))}
            </ul>
          );
        }

        if (block.kind === 'ordered_list') {
          return (
            <ol key={bIdx} className={isCompact ? 'space-y-1.5 pl-1' : 'space-y-2 pl-1'}>
              {block.items.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className={markerClass}>{item.marker}</span>
                  <span className="flex-1 min-w-0">
                    <InlineSpans text={item.text} />
                  </span>
                </li>
              ))}
            </ol>
          );
        }

        const joined = block.lines.join('\n');
        const preserveMultiSpace = / {2,}/.test(joined) || block.lines.length > 1;
        return (
          <p key={bIdx} className={preserveMultiSpace ? 'whitespace-pre-wrap' : undefined}>
            {block.lines.map((line, lIdx) => {
              const speakerParts = variant === 'prompt' ? splitSpeakerPrefix(line) : null;
              return (
                <Fragment key={lIdx}>
                  {lIdx > 0 && '\n'}
                  {speakerParts ? (
                    <>
                      <span className="font-medium text-ink">
                        {speakerParts.speaker}
                      </span>{' '}
                      <InlineSpans text={speakerParts.rest} />
                    </>
                  ) : (
                    <InlineSpans text={line} />
                  )}
                </Fragment>
              );
            })}
          </p>
        );
      })}
    </div>
  );
});
