import { CardBrowser } from './flashcards/CardBrowser';
import { DeckHub } from './flashcards/DeckHub';
import { ReviewRoom } from './flashcards/ReviewRoom';
import { parseFlashcardsStudyPath } from './flashcards/flashcardUtils';

interface FlashcardsViewProps {
  path: string;
  onNavigate: (path: string) => void;
}

/**
 * Flashcards (Joy + admins only; App redirects everyone else). The hub and browser live inside
 * the studio shell; the review room drops it like the Quiet Exam Room.
 */
export function FlashcardsView({ path, onNavigate }: FlashcardsViewProps) {
  const study = parseFlashcardsStudyPath(path);
  if (study) return <ReviewRoom key={study.deckId ?? 'all'} deckId={study.deckId} onNavigate={onNavigate} />;
  if (/^\/flashcards\/browse\/?$/.test(path)) return <CardBrowser onNavigate={onNavigate} />;
  return <DeckHub onNavigate={onNavigate} />;
}
