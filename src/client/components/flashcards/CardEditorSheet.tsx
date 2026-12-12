import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import {
  hasClozeSyntax,
  type FlashcardDeckSummary,
  type FlashcardType,
  type FlashcardWithState,
} from '../../../shared/flashcards';
import type { VisualSpec } from '../../../shared/contracts';
import { Sheet } from '../ui/Sheet';
import { SegmentedControl } from '../ui/SegmentedControl';
import { VisualRenderer } from '../VisualRenderer';
import { parseTags, wrapCloze, type FlashcardDraft } from './flashcardUtils';

const NEW_DECK = '__new__';

const FIELD_CLASS =
  'w-full rounded-[10px] border border-line-strong bg-white px-3 py-2.5 text-[15px] leading-[22px] text-ink placeholder:text-ink-muted focus:border-ink focus:outline-none';
const TEXTAREA_CLASS = `${FIELD_CLASS} field-sizing-content resize-none max-h-[40dvh]`;

export interface CardEditorSheetProps {
  open: boolean;
  onClose: () => void;
  /** Existing card to edit; omit to add a new card. */
  editing?: FlashcardWithState | null;
  /** Prefill for a new card (quick add into a deck, or Save to flashcards from review). */
  draft?: FlashcardDraft | null;
  /** Decks already on screen; loaded on open when omitted. */
  decks?: Pick<FlashcardDeckSummary, 'deckId' | 'name'>[];
  onSaved: (item: FlashcardWithState, mode: 'created' | 'updated') => void;
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block font-sans-display text-[13px] font-semibold text-ink">
        {label}
      </label>
      {children}
      {hint && <p className="text-[12.5px] leading-[18px] text-ink-muted">{hint}</p>}
    </div>
  );
}

function sameDeckName(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s*::\s*/g, '::').toLowerCase();
  return norm(a) === norm(b);
}

/**
 * Add or edit one card. Saving writes straight to Postgres (`createFlashcard` / `updateFlashcard`);
 * a new deck name is created first so it keeps its section and settings.
 */
export function CardEditorSheet({ open, onClose, editing, draft, decks, onSaved }: CardEditorSheetProps) {
  const { t } = useI18n();
  const ids = useId();
  const frontRef = useRef<HTMLTextAreaElement>(null);
  const [loadedDecks, setLoadedDecks] = useState<Pick<FlashcardDeckSummary, 'deckId' | 'name'>[] | null>(null);
  const deckList = decks ?? loadedDecks ?? [];

  const [deckChoice, setDeckChoice] = useState('');
  const [newDeckName, setNewDeckName] = useState('');
  const [cardType, setCardType] = useState<FlashcardType>('basic');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [extra, setExtra] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [visual, setVisual] = useState<VisualSpec | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Reset the form each time the sheet opens.
  useEffect(() => {
    if (!open) return;
    const source = editing?.card;
    setCardType(source?.cardType ?? draft?.cardType ?? 'basic');
    setFront(source?.front ?? draft?.front ?? '');
    setBack(source?.back ?? draft?.back ?? '');
    setExtra(source?.extra ?? draft?.extra ?? '');
    setTagsText((source?.tags ?? draft?.tags ?? []).join(', '));
    setVisual(source?.visual ?? draft?.visual);
    setError('');
    setSaving(false);
    if (source) {
      setDeckChoice(source.deckId);
      setNewDeckName('');
    } else if (draft?.deckId) {
      setDeckChoice(draft.deckId);
      setNewDeckName('');
    } else if (draft?.deckName) {
      setDeckChoice(NEW_DECK);
      setNewDeckName(draft.deckName);
    } else {
      setDeckChoice('');
      setNewDeckName('');
    }
  }, [open, editing, draft]);

  useEffect(() => {
    if (!open || decks) return;
    let active = true;
    api
      .getFlashcardDecks()
      .then((res) => active && setLoadedDecks(res.decks))
      .catch(() => active && setLoadedDecks([]));
    return () => {
      active = false;
    };
  }, [open, decks]);

  // Once decks are known: pick an existing deck that matches a typed name, or a sensible default.
  useEffect(() => {
    if (!open) return;
    if (deckChoice === NEW_DECK && newDeckName) {
      const match = deckList.find((d) => sameDeckName(d.name, newDeckName));
      if (match) {
        setDeckChoice(match.deckId);
        setNewDeckName('');
      }
    } else if (!deckChoice && deckList.length > 0) {
      setDeckChoice(deckList[0].deckId);
    } else if (!deckChoice && (decks || loadedDecks)) {
      setDeckChoice(NEW_DECK);
    }
  }, [open, deckList, deckChoice, newDeckName, decks, loadedDecks]);

  const isCloze = cardType === 'cloze';

  const handleWrapCloze = () => {
    const el = frontRef.current;
    const start = el?.selectionStart ?? front.length;
    const end = el?.selectionEnd ?? front.length;
    const next = wrapCloze(front, start, end);
    setFront(next.text);
    window.requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.selectionStart, next.selectionEnd);
    });
  };

  const handleSave = async () => {
    if (saving) return;
    const frontText = front.trim();
    const backText = back.trim();
    if (!frontText) return setError(t('flash.editorFrontRequired'));
    if (!isCloze && !backText) return setError(t('flash.editorBackRequired'));
    if (isCloze && !hasClozeSyntax(frontText)) return setError(t('flash.editorClozeRequired'));
    const typedDeck = newDeckName.trim().replace(/\s*::\s*/g, '::');
    if (deckChoice === NEW_DECK && !typedDeck) return setError(t('flash.editorDeckRequired'));
    if (!deckChoice) return setError(t('flash.editorDeckRequired'));

    setSaving(true);
    setError('');
    try {
      let deckId = deckChoice;
      if (deckChoice === NEW_DECK) {
        const existing = deckList.find((d) => sameDeckName(d.name, typedDeck));
        deckId = existing
          ? existing.deckId
          : (await api.saveFlashcardDeck({ name: typedDeck, section: draft?.deckSection })).deck.deckId;
      }
      const fields = {
        deckId,
        cardType,
        front: frontText,
        back: backText,
        extra: extra.trim(),
        tags: parseTags(tagsText),
      };
      if (editing) {
        const { item } = await api.updateFlashcard(editing.card.cardId, { ...fields, visual: visual ?? null });
        onSaved(item, 'updated');
      } else {
        const { item } = await api.createFlashcard({
          ...fields,
          visual,
          sourceQuestionId: draft?.sourceQuestionId ?? null,
        });
        onSaved(item, 'created');
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('flash.editorSaveError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => !saving && onClose()}
      title={editing ? t('flash.editorEditTitle') : t('flash.editorAddTitle')}
      closeLabel={t('common.close')}
      widthClassName="w-[min(36rem,100vw)]"
      footer={
        <div className="flex items-center justify-between gap-3">
          <p className="hidden min-w-0 truncate text-[12.5px] text-ink-muted sm:block">{t('flash.editorSaveHint')}</p>
          <div className="ml-auto flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-11 cursor-pointer whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-4 font-sans-display text-[14px] font-semibold text-ink-soft transition-tactile hover:bg-canvas disabled:opacity-50"
            >
              {t('flash.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[10px] bg-ink px-5 font-sans-display text-[14px] font-semibold text-white transition-tactile hover:bg-ink-hover disabled:opacity-60"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {editing ? t('flash.editorSaveChanges') : t('flash.editorSaveCard')}
            </button>
          </div>
        </div>
      }
    >
      <form
        className="space-y-5 pb-2"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void handleSave();
          }
        }}
      >
        <Field label={t('flash.editorDeck')} htmlFor={`${ids}-deck`}>
          <select
            id={`${ids}-deck`}
            value={deckChoice}
            onChange={(e) => setDeckChoice(e.target.value)}
            className={`${FIELD_CLASS} min-h-11 cursor-pointer font-sans-display`}
          >
            {!deckChoice && <option value="">{t('flash.editorDeckLoading')}</option>}
            {deckList.map((d) => (
              <option key={d.deckId} value={d.deckId}>
                {d.name.replace(/::/g, ' / ')}
              </option>
            ))}
            <option value={NEW_DECK}>{t('flash.editorNewDeckOption')}</option>
          </select>
          {deckChoice === NEW_DECK && (
            <input
              type="text"
              value={newDeckName}
              onChange={(e) => setNewDeckName(e.target.value)}
              placeholder={t('flash.editorNewDeckPlaceholder')}
              aria-label={t('flash.editorNewDeckName')}
              className={`${FIELD_CLASS} mt-2 min-h-11`}
            />
          )}
        </Field>

        <Field label={t('flash.editorType')}>
          <div>
            <SegmentedControl<FlashcardType>
              ariaLabel={t('flash.editorType')}
              value={cardType}
              onChange={setCardType}
              options={[
                { value: 'basic', label: t('flash.typeBasic') },
                { value: 'cloze', label: t('flash.typeCloze') },
              ]}
            />
          </div>
        </Field>

        <Field
          label={t('flash.editorFront')}
          htmlFor={`${ids}-front`}
          hint={isCloze ? t('flash.editorClozeHint') : undefined}
        >
          <textarea
            id={`${ids}-front`}
            ref={frontRef}
            value={front}
            onChange={(e) => setFront(e.target.value)}
            rows={4}
            className={`${TEXTAREA_CLASS} min-h-[112px]`}
          />
          {isCloze && (
            <button
              type="button"
              onClick={handleWrapCloze}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border border-line-strong bg-white px-3.5 font-sans-display text-[14px] font-semibold text-ink transition-tactile hover:bg-canvas"
            >
              <span aria-hidden="true" className="font-sans-text text-ink-soft">[…]</span>
              {t('flash.editorWrapCloze')}
            </button>
          )}
        </Field>

        <Field label={isCloze ? t('flash.editorBackCloze') : t('flash.editorBack')} htmlFor={`${ids}-back`}>
          <textarea
            id={`${ids}-back`}
            value={back}
            onChange={(e) => setBack(e.target.value)}
            rows={isCloze ? 2 : 4}
            className={`${TEXTAREA_CLASS} ${isCloze ? 'min-h-[68px]' : 'min-h-[112px]'}`}
          />
        </Field>

        {visual && (
          <div className="space-y-2 rounded-[12px] border border-line bg-white p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] font-medium text-ink-soft">{t('flash.editorDiagram')}</p>
              <button
                type="button"
                onClick={() => setVisual(undefined)}
                className="min-h-11 cursor-pointer rounded-[10px] px-3 font-sans-display text-[13px] font-semibold text-ink-soft transition-tactile hover:bg-stone hover:text-ink"
              >
                {t('flash.editorRemoveDiagram')}
              </button>
            </div>
            <VisualRenderer visual={visual} compact />
          </div>
        )}

        <Field label={t('flash.editorExtra')} htmlFor={`${ids}-extra`}>
          <textarea
            id={`${ids}-extra`}
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            rows={2}
            className={`${TEXTAREA_CLASS} min-h-[68px]`}
          />
        </Field>

        <Field label={t('flash.editorTags')} htmlFor={`${ids}-tags`} hint={t('flash.editorTagsHint')}>
          <input
            id={`${ids}-tags`}
            type="text"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            className={`${FIELD_CLASS} min-h-11`}
          />
        </Field>

        {error && (
          <p role="alert" className="rounded-[10px] bg-repair-bg px-3 py-2 text-[13px] font-medium text-repair-text">
            {error}
          </p>
        )}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Sheet>
  );
}
