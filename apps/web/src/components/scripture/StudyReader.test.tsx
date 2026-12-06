import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { StudyReader } from './StudyReader';
import type { SourceUnit } from '../../api/types';

const units = [{
  id: 'mrk-1-1', bookKey: 'MRK', chapter: 1, verse: 1, ordinal: 1,
  citation: 'Mark 1:1',
  canonicalText: 'The beginning of the gospel of Jesus Christ, the Son of God.',
}] as SourceUnit[];

function mount() {
  return render(<StudyReader units={units} entries={[]} ready onHighlight={vi.fn()} onNote={vi.fn()} onOpenNotes={vi.fn()} />);
}

it('marks dictionary words in the library reader and opens the definition card', () => {
  mount();
  const word = screen.getByRole('button', { name: 'gospel' });
  expect(word).toBeInTheDocument();
  // Ordinary words stay plain text.
  expect(screen.queryByRole('button', { name: 'beginning' })).not.toBeInTheDocument();
  fireEvent.click(word);
  expect(screen.getByText(/The good news of God's kingdom/)).toBeInTheDocument();
  expect(screen.getByText(/La buena noticia de Jesús/)).toBeInTheDocument();
});
