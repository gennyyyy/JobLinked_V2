import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Check, Search, Trash2 } from "lucide-react";
import useAuth from "../hooks/useAuth";
import { resolveNotificationLink } from "../utils/notificationLinks";
import { getNotificationVisual } from "../utils/notificationVisual";
import { listNotifications, markRead, deleteNotification } from "../services/notifications";
import { PageSkeleton } from './Skeletons'
import ConfirmationModal from "./ConfirmationModal";
import Flash from "./Flash";
import Toast from "./Toast";
import { EmptyState, PageHeading, Panel } from "./design";
import { Pager } from "./dashboard";
import { cn } from "@/lib/utils";

// One Panel: All/Unread segmented tabs + search in a single row, a slim bulk
// toolbar above the list, then compact rows. Search, filter and paging run on
// the server: `rows` is exactly the visible page, `total` the matching count,
// and `all`/`unread` stay the true totals for the tabs and the badge (BH-18).

const PAGE_SIZE = 8

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

function NotificationRow({ n, role, selected, onToggleSelect, onMarkRead }) {
  const visual = getNotificationVisual(n);
  const Icon = visual.icon;
  const link = resolveNotificationLink(n, role);
  const date = formatDate(n.created_at);
  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-lg px-3 py-3",
        !n.is_read && "bg-blue-soft/50",
      )}
    >
      <Input
        type="checkbox"
        checked={!!selected}
        onChange={() => onToggleSelect(n.id)}
        aria-label={`Select notification ${n.title}`}
        className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
      />
      <span data-notification-tone={visual.tone} className={cn("soft-icon hidden sm:flex", n.is_read && "bg-muted text-muted-foreground")}>
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-x-2">
          {!n.is_read && <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
          <h2 className={cn("text-sm font-medium", n.is_read ? "text-navy/60" : "text-navy")}>{n.title}</h2>
          {date && (
            <time dateTime={n.created_at} className="whitespace-nowrap text-micro text-muted-foreground">
              · {date}
            </time>
          )}
        </div>
        <p className={cn("text-xs leading-6", n.is_read ? "text-muted-foreground" : "text-navy/80")}>{n.message}</p>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {!n.is_read && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onMarkRead(n.id)}>
            <Check data-icon="inline-start" />
            Mark read
          </Button>
        )}
        {link && (
          <Link
            to={link}
            onClick={() => !n.is_read && onMarkRead?.(n.id)}
            className="text-link text-xs"
          >
            View details
            <ArrowUpRight data-icon="inline-end" />
          </Link>
        )}
      </div>
    </li>
  );
}

export default function NotificationsPage({
  title = 'Stay in the loop.',
  subtitle = 'Application updates, accreditation decisions, and community notices, all in one place.',
}) {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [unread, setUnread] = useState(0);
  const [all, setAll] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // One object so a filter change and its page reset land in the same render
  // (and therefore the same fetch).
  const [filters, setFilters] = useState({ view: "all", search: "", page: 1 });
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [toast, setToast] = useState(null);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const closeToast = useCallback(() => setToast(null), []);

  // Search is typed locally, then debounced into the server query (~300ms).
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = search.trim();
      setFilters((f) => (f.search === next ? f : { ...f, search: next, page: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!user) return undefined;
    let alive = true;
    listNotifications(user.id, {
      unreadOnly: filters.view === "unread",
      search: filters.search,
      page: filters.page,
      pageSize: PAGE_SIZE,
    })
      .then((envelope) => {
        if (!alive) return;
        setRows(envelope?.data || []);
        setTotal(Number(envelope?.total) || 0);
        setUnread(Number(envelope?.unread) || 0);
        setAll(Number(envelope?.all) || 0);
      })
      .catch((err) => { if (alive) setError(err.message || "Failed to load notifications") })
      .finally(() => { if (alive) setLoading(false) });
    return () => { alive = false; };
  }, [user, filters]);

  const selectView = (view) => {
    setFilters((f) => ({ ...f, view, page: 1 }));
    setSelected(new Set());
  };

  const selectPage = (page) => {
    setFilters((f) => ({ ...f, page }));
    setSelected(new Set());
  };

  async function handleMarkRead(id) {
    try {
      await markRead(id);
      setRows((prev) => (filters.view === "unread"
        ? prev.filter((n) => n.id !== id)
        : prev.map((n) => (n.id === id ? { ...n, is_read: true } : n))));
      if (filters.view === "unread") {
        setTotal((t) => Math.max(0, t - 1));
        // The page emptied under the update: step back instead of showing a gap.
        if (filters.page > 1 && rows.length === 1) {
          setFilters((f) => ({ ...f, page: f.page - 1 }));
        }
      }
      setUnread((u) => Math.max(0, u - 1));
    } catch (err) {
      setError(err.message || "Failed to mark as read");
    }
  }

  function handleToggleSelect(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleToggleSelectAll() {
    setSelected(allSelected ? new Set() : new Set(rows.map((n) => n.id)));
  }

  async function handleBulkMarkRead() {
    const ids = [...selected];
    if (ids.length === 0) return;
    const results = await Promise.allSettled(ids.map((id) => markRead(id)));
    const succeeded = ids.filter((_, i) => results[i].status === "fulfilled");
    const failed = ids.length - succeeded.length;
    const readCount = rows.filter((n) => !n.is_read && succeeded.includes(n.id)).length;
    setRows((prev) => (filters.view === "unread"
      ? prev.filter((n) => !succeeded.includes(n.id))
      : prev.map((n) => (succeeded.includes(n.id) ? { ...n, is_read: true } : n))));
    setUnread((u) => Math.max(0, u - readCount));
    if (filters.view === "unread") {
      setTotal((t) => Math.max(0, t - readCount));
      // The page emptied under the update: step back instead of showing a gap.
      if (filters.page > 1 && succeeded.length === rows.length) {
        setFilters((f) => ({ ...f, page: f.page - 1 }));
      }
    }
    setSelected((prev) => new Set([...prev].filter((id) => !succeeded.includes(id))));
    if (failed > 0) {
      setToast({ message: `Marked ${succeeded.length} of ${ids.length} as read, ${failed} failed`, variant: "error" });
    } else {
      setToast({ message: `${succeeded.length} notification(s) marked as read.`, variant: "success" });
    }
  }

  async function handleBulkDelete() {
    const ids = [...selected];
    if (ids.length === 0) return;
    const results = await Promise.allSettled(ids.map((id) => deleteNotification(id)));
    const succeeded = ids.filter((_, i) => results[i].status === "fulfilled");
    const failed = ids.length - succeeded.length;
    const unreadDeleted = rows.filter((n) => !n.is_read && succeeded.includes(n.id)).length;
    setRows((prev) => prev.filter((n) => !succeeded.includes(n.id)));
    setTotal((t) => Math.max(0, t - succeeded.length));
    setAll((a) => Math.max(0, a - succeeded.length));
    setUnread((u) => Math.max(0, u - unreadDeleted));
    setSelected((prev) => new Set([...prev].filter((id) => !succeeded.includes(id))));
    // The page emptied under the deletes: step back instead of showing a gap.
    if (filters.page > 1 && succeeded.length === rows.length) {
      setFilters((f) => ({ ...f, page: f.page - 1 }));
    }
    if (failed > 0) {
      setToast({ message: `Deleted ${succeeded.length} of ${ids.length}, ${failed} failed`, variant: "error" });
    } else {
      setToast({ message: `${succeeded.length} notification(s) deleted.`, variant: "success" });
    }
  }

  if (loading) return <PageSkeleton stats={0} panels={2} />;

  const allSelected = rows.length > 0 && rows.every((n) => selected.has(n.id));
  const someSelected = !allSelected && rows.some((n) => selected.has(n.id));
  const tabClass = (active) => cn(
    "min-h-9 rounded-md px-3 text-xs font-medium transition-colors",
    active ? "bg-primary text-white" : "text-muted-foreground hover:text-navy",
  );

  return (
    <>
      <Toast message={toast?.message} variant={toast?.variant} onClose={closeToast} />
      {confirmBulk && (
        <ConfirmationModal
          message={`Delete ${selected.size} notification(s)?`}
          confirmLabel="Delete"
          danger
          onCancel={() => setConfirmBulk(false)}
          onConfirm={() => {
            setConfirmBulk(false);
            handleBulkDelete();
          }}
        />
      )}

      <PageHeading title={title} description={subtitle} />

      {error && (
        <Flash variant="error">{error}</Flash>
      )}

      <Panel
        title="Your notifications"
        description={`${unread} unread · ${all} total`}
      >
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:w-72">
            <label htmlFor="notification-search" className="sr-only">Search notifications</label>
            <InputGroup>
              <InputGroupInput
                id="notification-search"
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setSelected(new Set()) }}
                placeholder="Search your notifications…"
              />
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
            </InputGroup>
          </div>
          <div className="inline-flex rounded-lg border border-border bg-card p-1" role="group" aria-label="Filter notifications">
            <button
              type="button"
              aria-pressed={filters.view === "all"}
              onClick={() => selectView("all")}
              className={tabClass(filters.view === "all")}
            >
              All ({all})
            </button>
            <button
              type="button"
              aria-pressed={filters.view === "unread"}
              onClick={() => selectView("unread")}
              className={tabClass(filters.view === "unread")}
            >
              Unread ({unread})
            </button>
          </div>
        </div>

        {all === 0 ? (
          <EmptyState
            title="No notifications yet."
            description="Updates regarding your accreditations, jobs, and system notices will appear here."
          />
        ) : total === 0 ? (
          filters.search ? (
            <div className="py-14 text-center">
              <p className="text-sm font-semibold text-navy">No notifications match this search.</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
                Clear the search to see all notifications.
              </p>
              <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => setSearch("")}>
                Clear search
              </Button>
            </div>
          ) : (
            <EmptyState
              title="No unread notifications."
              description="You have read all your notifications."
            />
          )
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                <Input
                  type="checkbox"
                  checked={allSelected}
                  onChange={handleToggleSelectAll}
                  aria-label="Select all notifications"
                  ref={(el) => {
                    if (el) el.indeterminate = someSelected;
                  }}
                  className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                />
                Select all
              </label>
              {selected.size > 0 && (
                <>
                  <Button type="button" variant="outline" size="sm" onClick={handleBulkMarkRead}>
                    Mark selected as read
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmBulk(true)}
                    className="text-destructive"
                  >
                    <Trash2 data-icon="inline-start" />
                    Delete selected
                  </Button>
                </>
              )}
            </div>
            <ul className="flex flex-col divide-y">
              {rows.map((n) => (
                <NotificationRow
                  key={n.id}
                  n={n}
                  role={user?.role}
                  selected={selected.has(n.id)}
                  onToggleSelect={handleToggleSelect}
                  onMarkRead={handleMarkRead}
                />
              ))}
            </ul>
            <Pager page={filters.page} pageSize={PAGE_SIZE} total={total} onChange={selectPage} label="notifications" />
          </>
        )}
      </Panel>
    </>
  );
}
