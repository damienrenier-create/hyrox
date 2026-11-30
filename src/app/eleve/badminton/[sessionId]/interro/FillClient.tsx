"use client";

import { Fragment, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { FillPart } from "@/lib/badminton-quiz";
import { submitFillAction } from "../../../badminton-quiz-actions";
import { btn, ui } from "@/lib/ui";

// Texte a trous : les 4 criteres du coup, un champ par mot-cle manquant ; une seule tentative.
export function FillClient({ sessionId, lines, blanks, maxChars }: { sessionId: string; lines: FillPart[][]; blanks: number; maxChars: number }) {
  const router = useRouter();
  const [typed, setTyped] = useState<string[]>(() => Array.from({ length: blanks }, () => ""));
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const filled = typed.filter((t) => t.trim()).length;

  function send() {
    if (filled < blanks && !confirm(`Il te reste ${blanks - filled} trou(s) vide(s) : un trou vide compte 0. Envoyer quand même ?`)) return;
    if (!confirm("Envoyer ton interro ? Il n'y a qu'une seule tentative.")) return;
    setError("");
    startTransition(async () => {
      const res = await submitFillAction(sessionId, typed);
      if ("error" in res) { setError(res.error); return; }
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {error && <p className={ui.alertErr}>{error}</p>}
      <ol className="space-y-3">
        {lines.map((parts, i) => (
          <li key={i} className={`${ui.card} p-3 leading-[2.6] text-base`}>
            <span className="font-extrabold text-ink-3 mr-1">{i + 1}.</span>
            {parts.map((p, j) =>
              typeof p === "string" ? (
                <Fragment key={j}>{p}</Fragment>
              ) : (
                <input
                  key={j}
                  type="text"
                  value={typed[p.blank]}
                  onChange={(e) => { const v = e.target.value.slice(0, maxChars); setTyped((t) => t.map((x, k) => (k === p.blank ? v : x))); }}
                  aria-label={`Critère ${i + 1}, mot manquant`}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  className="mx-1 inline-block w-32 rounded-lg border-2 border-brand/50 bg-paper px-2 py-0.5 text-base font-bold leading-normal text-ink focus:border-brand focus:outline-none"
                />
              ),
            )}
          </li>
        ))}
      </ol>
      <button onClick={send} disabled={pending} className={`${btn.lgPrimary} w-full`}>{pending ? "Envoi…" : `Envoyer mon interro (${filled}/${blanks} trous remplis)`}</button>
    </div>
  );
}
