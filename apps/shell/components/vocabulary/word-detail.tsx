"use client";

import { useEffect, useState } from "react";
import type { VocabWord, VocabConnection } from "@/lib/vocabulary-api";
import {
  fetchWord,
  enrichWordApi,
  deleteConnection,
  createConnection,
} from "@/lib/vocabulary-api";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useScrollLock } from "@/lib/use-scroll-lock";
import { humanizeActionError, humanizeError } from "@/lib/humanize-error";

interface WordDetailProps {
  wordId: string;
  allWords: VocabWord[];
  /** The site's owner, the only one the changes below are accepted from. */
  canEdit: boolean;
  onClose: () => void;
  onWordUpdated: () => void;
}

const CONNECTION_TYPES = [
  "synonym",
  "antonym",
  "related",
  "translation",
  "root",
] as const;

export function WordDetail({
  wordId,
  allWords,
  canEdit,
  onClose,
  onWordUpdated,
}: WordDetailProps) {
  const [word, setWord] = useState<VocabWord | null>(null);
  const [connections, setConnections] = useState<VocabConnection[]>([]);
  const [connectedWords, setConnectedWords] = useState<VocabWord[]>([]);
  const [enriching, setEnriching] = useState(false);
  const [showConnectForm, setShowConnectForm] = useState(false);
  const [connectTarget, setConnectTarget] = useState("");
  const [connectType, setConnectType] = useState<string>("related");
  const [adding, setAdding] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  // loadError only drives the pre-load dialog; actionError is the banner over
  // a loaded word. Kept apart so a failed write never reads as a failed load.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const containerRef = useFocusTrap<HTMLDivElement>();
  useScrollLock();

  useEffect(() => {
    loadWord();
  }, [wordId]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function loadWord() {
    setLoadError(null);
    try {
      const data = await fetchWord(wordId);
      setWord(data.word);
      setConnections(data.connections);
      setConnectedWords(data.connectedWords);
    } catch (err) {
      setLoadError(humanizeError(err, "Failed to load word details."));
    }
  }

  // SHAN-650: each write applies its own result instead of refetching the
  // word, so a write that saved can never be reported as a failure by a
  // refetch that didn't (which invited a duplicate add or a 404ing delete).
  async function handleEnrich() {
    setEnriching(true);
    setActionError(null);
    try {
      setWord(await enrichWordApi(wordId));
      onWordUpdated();
    } catch (err) {
      setActionError(humanizeActionError(err, "Failed to enrich word."));
    } finally {
      setEnriching(false);
    }
  }

  async function handleAddConnection() {
    if (!connectTarget || adding) return;
    setAdding(true);
    setActionError(null);
    try {
      const connection = await createConnection({
        fromWordId: wordId,
        toWordId: connectTarget,
        connectionType: connectType,
      });
      const target = allWords.find((w) => w.id === connectTarget);
      setConnections((prev) => [...prev, connection]);
      if (target) {
        setConnectedWords((prev) =>
          prev.some((w) => w.id === target.id) ? prev : [...prev, target]
        );
      }
      setShowConnectForm(false);
      setConnectTarget("");
    } catch (err) {
      setActionError(humanizeActionError(err, "Failed to add connection."));
    } finally {
      setAdding(false);
    }
  }

  async function handleDeleteConnection(connId: string) {
    if (removingId) return;
    setRemovingId(connId);
    setActionError(null);
    try {
      await deleteConnection(connId);
      setConnections((prev) => prev.filter((c) => c.id !== connId));
    } catch (err) {
      setActionError(humanizeActionError(err, "Failed to delete connection."));
    } finally {
      setRemovingId(null);
    }
  }

  if (!word) {
    return (
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Loading word"
        aria-busy={!loadError}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
        onClick={onClose}
      >
        <div
          className="bg-gray-900 border border-white/10 rounded-lg p-6 max-w-lg w-full mx-4 max-h-[80vh] overflow-y-auto overscroll-contain"
          onClick={(e) => e.stopPropagation()}
        >
          {loadError ? (
            <div role="alert" className="text-center space-y-3">
              <p className="text-sm text-red-400">{loadError}</p>
              <div className="flex gap-2 justify-center">
                <button
                  onClick={loadWord}
                  className="px-3 py-1.5 text-xs bg-white/10 hover:bg-white/15 text-white rounded transition-colors"
                >
                  Retry
                </button>
                <button
                  onClick={onClose}
                  className="px-3 py-1.5 text-xs bg-white/5 hover:bg-white/10 text-gray-400 rounded transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <div role="status" aria-label="Loading word">
              <span className="sr-only">Loading word…</span>
              <div className="mb-4">
                <div className="h-7 w-40 rounded bg-white/8 animate-pulse" />
                <div className="mt-2 flex items-center gap-2">
                  <div className="h-4 w-14 rounded bg-white/8 animate-pulse" />
                  <div className="h-3 w-12 rounded bg-white/8 animate-pulse" />
                </div>
              </div>
              <div className="mb-4 space-y-1.5">
                <div className="h-3 w-20 rounded bg-white/8 animate-pulse" />
                <div className="h-3 w-11/12 rounded bg-white/8 animate-pulse" />
                <div className="h-3 w-3/4 rounded bg-white/8 animate-pulse" />
              </div>
              <div className="mb-4 space-y-1.5">
                <div className="h-3 w-16 rounded bg-white/8 animate-pulse" />
                <div className="h-3 w-10/12 rounded bg-white/8 animate-pulse" />
              </div>
              <div className="mb-6 h-7 w-28 rounded bg-white/8 animate-pulse" />
              <div className="border-t border-white/8 pt-4 space-y-2">
                <div className="h-3 w-24 rounded bg-white/8 animate-pulse" />
                <div className="h-8 w-full rounded bg-white/8 animate-pulse" />
                <div className="h-8 w-full rounded bg-white/8 animate-pulse" />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const otherWords = allWords.filter((w) => w.id !== wordId);

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="word-detail-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="bg-gray-900 border border-white/10 rounded-lg p-6 max-w-lg w-full mx-4 max-h-[80vh] overflow-y-auto overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 id="word-detail-title" className="text-2xl font-bold text-white">{word.word}</h2>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-xs px-1.5 py-0.5 border border-white/10 rounded text-gray-400">
                {word.language}
              </span>
              {word.partOfSpeech && (
                <span className="text-xs text-gray-400 italic">
                  {word.partOfSpeech}
                </span>
              )}
              {word.pronunciation && (
                <span className="text-sm text-gray-400">
                  {word.pronunciation}
                </span>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="text-gray-400 hover:text-white text-xl"
          >
            &times;
          </button>
        </div>

        {actionError && (
          <div role="alert" className="mb-4 px-3 py-2 rounded bg-red-500/10 border border-red-500/20 text-xs text-red-300">
            {actionError}
          </div>
        )}

        {word.definition && (
          <div className="mb-4">
            <h3 className="text-xs text-gray-400 uppercase mb-1">
              Definition
            </h3>
            <p className="text-sm text-gray-300">{word.definition}</p>
          </div>
        )}

        {word.exampleSentence && (
          <div className="mb-4">
            <h3 className="text-xs text-gray-400 uppercase mb-1">Example</h3>
            <p className="text-sm text-gray-300 italic">
              {word.exampleSentence}
            </p>
          </div>
        )}

        {(word.labels as string[])?.length > 0 && (
          <div className="mb-4">
            <h3 className="text-xs text-gray-400 uppercase mb-1">Labels</h3>
            <div className="flex flex-wrap gap-1">
              {(word.labels as string[]).map((label) => (
                <span
                  key={label}
                  className="text-xs px-2 py-0.5 bg-blue-500/10 border border-blue-500/20 rounded text-blue-400"
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
        )}

        {canEdit && (
          <button
            onClick={handleEnrich}
            disabled={enriching}
            className="mb-6 px-3 py-1.5 text-xs bg-purple-600/20 border border-purple-500/30 text-purple-400 rounded hover:bg-purple-600/30 disabled:opacity-50 transition-colors"
          >
            {enriching ? "Enriching..." : "Re-enrich with AI"}
          </button>
        )}

        {/* Connections */}
        <div className="border-t border-white/8 pt-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs text-gray-400 uppercase">Connections</h3>
            {canEdit && (
              <button
                onClick={() => setShowConnectForm(!showConnectForm)}
                className="text-xs text-blue-400 hover:text-blue-300"
              >
                {showConnectForm ? "Cancel" : "+ Connect"}
              </button>
            )}
          </div>

          {showConnectForm && (
            <div className="flex flex-wrap items-end gap-2 mb-3 p-3 bg-white/5 rounded">
              {/* SHAN-532: both selects sit behind the "+ Connect" toggle, so a
                  Lighthouse pass never opens them and never reports them. Same
                  unnamed-combobox defect as the filter bar regardless. */}
              <select
                aria-label="Word to connect"
                value={connectTarget}
                onChange={(e) => setConnectTarget(e.target.value)}
                className="flex-1 min-w-[120px] px-2 py-1.5 bg-white/5 border border-white/10 rounded text-xs text-white focus:outline-none"
              >
                <option value="">Select word...</option>
                {otherWords.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.word} ({w.language})
                  </option>
                ))}
              </select>
              <select
                aria-label="Connection type"
                value={connectType}
                onChange={(e) => setConnectType(e.target.value)}
                className="px-2 py-1.5 bg-white/5 border border-white/10 rounded text-xs text-white focus:outline-none"
              >
                {CONNECTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <button
                onClick={handleAddConnection}
                disabled={!connectTarget || adding}
                className="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 text-white rounded transition-colors"
              >
                {adding ? "Adding..." : "Add"}
              </button>
            </div>
          )}

          {connections.length === 0 ? (
            <p className="text-xs text-gray-400">No connections yet.</p>
          ) : (
            <div className="space-y-2">
              {connections.map((conn) => {
                const isFrom = conn.fromWordId === wordId;
                const otherId = isFrom ? conn.toWordId : conn.fromWordId;
                const otherWord = connectedWords.find(
                  (w) => w.id === otherId
                );
                return (
                  <div
                    key={conn.id}
                    className="flex items-center justify-between p-2 bg-white/5 rounded text-sm"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-xs px-1.5 py-0.5 bg-white/5 border border-white/10 rounded text-gray-400">
                        {conn.connectionType}
                      </span>
                      <span className="text-gray-300">
                        {isFrom ? "\u2192" : "\u2190"}{" "}
                        {otherWord?.word || "Unknown"}
                      </span>
                      <span className="text-xs text-gray-400">
                        ({otherWord?.language})
                      </span>
                    </div>
                    {canEdit && (
                      <button
                        onClick={() => handleDeleteConnection(conn.id)}
                        disabled={removingId !== null}
                        aria-label={removingId === conn.id ? "Deleting connection" : "Delete connection"}
                        className="text-xs text-gray-400 hover:text-red-400 disabled:opacity-50 disabled:hover:text-gray-400"
                      >
                        &times;
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
