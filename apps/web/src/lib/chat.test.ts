import { describe, it, expect } from 'vitest';
import { mergeMessages } from './chat';
import type { ChatMessage } from './chat';
describe('chat history reconciliation', () => {
  it('deduplicates acknowledgements and broadcasts while preserving stable chronological order', () => {
    const make = (id: string, time: string): ChatMessage => ({
      id,
      createdAt: time,
      eventId: 'event',
      weddingId: 'wedding',
      senderId: 'user',
      senderName: 'Planner',
      clientMessageId: id,
      body: '<script>plain text</script>',
    });
    const a = make('a', '2027-01-01T00:00:00Z'),
      b = make('b', a.createdAt),
      c = make('c', '2027-01-02T00:00:00Z');
    expect(mergeMessages([c, b], [a, b], [c]).map((row) => row.id)).toEqual(['a', 'b', 'c']);
    expect(mergeMessages([a])[0]!.body).toBe('<script>plain text</script>');
  });
});
