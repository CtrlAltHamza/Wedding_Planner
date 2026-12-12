export interface ChatMessage {
  id: string;
  eventId: string;
  weddingId: string;
  senderId: string | null;
  senderName: string;
  clientMessageId: string;
  body: string;
  createdAt: string;
}
export interface ChatHistory {
  items: ChatMessage[];
  nextCursor: string | null;
}
export function mergeMessages(...groups: ChatMessage[][]) {
  const byId = new Map<string, ChatMessage>();
  for (const group of groups) for (const item of group) byId.set(item.id, item);
  return [...byId.values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}
