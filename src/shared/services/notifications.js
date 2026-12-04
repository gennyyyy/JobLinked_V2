import { api } from '../lib/api';
import { NOTIFICATIONS_CHANGED } from '../utils/notificationEvents';

// user_id always comes from the session token, never params. Returns the
// { data, total, unread, all, page, pageSize } envelope: `data` is one page,
// `unread`/`all` are the true totals across every row (BH-18).
export async function listNotifications(userId, { unreadOnly = false, search = '', page, pageSize } = {}) {
  void userId;
  return api.get('notifications/mine', { unreadOnly, search, page, pageSize });
}

export async function markRead(id) {
  const result = await api.post(`notifications/${id}/read`);
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  return result;
}

export async function markAllRead(userId) {
  void userId;
  const result = await api.post('notifications/read-all');
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  return result;
}

export async function deleteNotification(id) {
  const result = await api.del(`notifications/${id}`);
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  return result;
}
