"use client";

import type { VocabWord } from "@/lib/vocabulary-api";

const LANGUAGE_COLORS: Record<string, string> = {
  english: "border-blue-500/30 text-blue-400",
  chinese: "border-red-500/30 text-red-400",
  spanish: "border-yellow-500/30 text-yellow-400",
  french: "border-purple-500/30 text-purple-400",
};

function getLangStyle(language: string) {
  return LANGUAGE_COLORS[language.toLowerCase()] || "border-gray-500/30 text-gray-400";
}

interface WordCardProps {
  word: VocabWord;
  onClick: (word: VocabWord) => void;
  /** Only the site's owner can delete; left out for everyone else. */
  onDelete?: (id: string) => void;
  deleting?: boolean;
}

export function WordCard({ word, onClick, onDelete, deleting }: WordCardProps) {
  const langStyle = getLangStyle(word.language);

  return (
    <div
      onClick={() => onClick(word)}
      className="group relative p-4 bg-white/5 border border-white/8 rounded-lg cursor-pointer hover:bg-white/8 hover:border-white/15 transition-all"
    >
      {onDelete && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (!deleting) onDelete(word.id);
          }}
          disabled={deleting}
          aria-label={deleting ? "Deleting word" : "Delete word"}
          className={`absolute top-2 right-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-xs ${
            deleting
              ? "text-gray-400 cursor-not-allowed"
              : "text-gray-400 hover:text-red-400"
          }`}
        >
          {deleting ? "..." : "\u00d7"}
        </button>
      )}

      <div className="flex items-baseline gap-2 mb-1">
        <span className="text-lg font-semibold text-white">{word.word}</span>
        {word.pronunciation && (
          <span className="text-xs text-gray-400">{word.pronunciation}</span>
        )}
      </div>

      <div className="flex items-center gap-2 mb-2">
        <span
          className={`text-xs px-1.5 py-0.5 border rounded ${langStyle}`}
        >
          {word.language}
        </span>
        {word.partOfSpeech && (
          <span className="text-xs text-gray-400 italic">
            {word.partOfSpeech}
          </span>
        )}
      </div>

      {word.definition && (
        <p className="text-sm text-gray-400 mb-2 line-clamp-2">
          {word.definition}
        </p>
      )}

      {(word.labels as string[])?.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {(word.labels as string[]).map((label) => (
            <span
              key={label}
              className="text-xs px-1.5 py-0.5 bg-white/5 border border-white/10 rounded text-gray-400"
            >
              {label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
