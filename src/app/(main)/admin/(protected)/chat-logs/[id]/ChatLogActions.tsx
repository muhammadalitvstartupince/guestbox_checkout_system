"use client";

import { useState, useTransition } from "react";
import { markChatContacted, saveChatNote } from "./actions";

const btnClass = "rounded-lg px-4 py-2 text-sm font-medium transition disabled:opacity-60";

export function MarkContactedButton({ conversationId, contacted }: { conversationId: string; contacted: boolean }) {
  const [isPending, startTransition] = useTransition();

  if (contacted) {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
        Contacted
      </div>
    );
  }

  return (
    <button
      disabled={isPending}
      onClick={() => startTransition(() => markChatContacted(conversationId))}
      className={`${btnClass} bg-emerald-600 text-white hover:bg-emerald-700`}
    >
      {isPending ? "Saving..." : "Mark as Contacted"}
    </button>
  );
}

export function AdminNotesForm({ conversationId, initialNotes }: { conversationId: string; initialNotes: string }) {
  const [notes, setNotes] = useState(initialNotes);
  const [isPending, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);

  function handleSave() {
    setSaved(false);
    startTransition(async () => {
      await saveChatNote(conversationId, notes);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    });
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Internal Notes</h3>
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={4}
        placeholder="Add internal notes about this conversation..."
        className="w-full resize-none rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
      />
      <div className="flex items-center gap-2">
        <button
          onClick={handleSave}
          disabled={isPending}
          className={`${btnClass} bg-indigo-600 text-white hover:bg-indigo-700`}
        >
          {isPending ? "Saving..." : "Save Notes"}
        </button>
        {saved && <span className="text-xs text-emerald-600 dark:text-emerald-400">Saved</span>}
      </div>
    </div>
  );
}
