/**
 * Lightweight queue for deferrable online-only actions (e.g., pending WhatsApp/notification shares)
 * triggered while offline. Actions are NEVER marked successful until actually executed online.
 */

export type QueuedActionType = "whatsapp_share";

export interface QueuedOfflineAction {
  id: string;
  userId: string;
  type: QueuedActionType;
  label: string;
  payload: Record<string, any>;
  createdAt: string;
  status: "pending" | "ready_to_execute";
}

const QUEUE_KEY = "lawyerAppOfflineActionQueue_v1";

function readQueue(): QueuedOfflineAction[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(items: QueuedOfflineAction[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

export function enqueueOfflineAction(input: {
  userId: string;
  type: QueuedActionType;
  label: string;
  payload: Record<string, any>;
}): QueuedOfflineAction {
  const item: QueuedOfflineAction = {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    userId: input.userId,
    type: input.type,
    label: input.label,
    payload: input.payload,
    createdAt: new Date().toISOString(),
    status: "pending",
  };
  const next = [...readQueue(), item].slice(-50);
  writeQueue(next);
  return item;
}

export function getQueuedOfflineActions(userId?: string): QueuedOfflineAction[] {
  const items = readQueue();
  if (!userId) return items;
  return items.filter((i) => i.userId === userId);
}

export function removeQueuedOfflineAction(actionId: string): void {
  const next = readQueue().filter((i) => i.id !== actionId);
  writeQueue(next);
}

export function popNextPendingWhatsAppAction(
  userId: string,
): QueuedOfflineAction | null {
  const items = readQueue();
  const next = items.find(
    (i) => i.userId === userId && i.type === "whatsapp_share",
  );
  return next || null;
}
