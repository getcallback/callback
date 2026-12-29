"use client";

import { useEffect, useRef } from "react";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, getIndentUnit, HighlightStyle, indentOnInput, indentUnit, StreamLanguage, type StreamParser, syntaxHighlighting } from "@codemirror/language";
import { Compartment, countColumn, EditorState, Prec, type StateCommand, Transaction } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";

const c = () => import("@codemirror/legacy-modes/mode/clike");
const js = () => import("@codemirror/legacy-modes/mode/javascript");
/** Only the language they write in is loaded. PHP has none here, and is plain text. */
const PARSERS: Record<string, () => Promise<StreamParser<unknown>>> = {
  Python: async () => (await import("@codemirror/legacy-modes/mode/python")).python,
  JavaScript: async () => (await js()).javascript, TypeScript: async () => (await js()).typescript,
  SQL: async () => (await import("@codemirror/legacy-modes/mode/sql")).sqlite,
  Java: async () => (await c()).java, "C++": async () => (await c()).cpp, C: async () => (await c()).c, "C#": async () => (await c()).csharp, Kotlin: async () => (await c()).kotlin, Scala: async () => (await c()).scala, Dart: async () => (await c()).dart,
  Go: async () => (await import("@codemirror/legacy-modes/mode/go")).go, Rust: async () => (await import("@codemirror/legacy-modes/mode/rust")).rust, Swift: async () => (await import("@codemirror/legacy-modes/mode/swift")).swift,
  Ruby: async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby, Bash: async () => (await import("@codemirror/legacy-modes/mode/shell")).shell,
};

const look = [
  EditorView.theme({
    "&": { color: "var(--ink)" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "inherit", lineHeight: "inherit" },
    ".cm-content": { padding: "0.75rem 0", minHeight: "16rem", caretColor: "var(--ink)" },
    // On a phone a long line goes on under itself, so nobody edits what they cannot see.
    "@media (width < 48rem)": { ".cm-content": { whiteSpace: "break-spaces", overflowWrap: "anywhere", flexShrink: "1" } },
    ".cm-line": { padding: "0 0.875rem 0 0" },
    ".cm-gutters": { background: "var(--page)", color: "var(--quiet)", border: "none" },
    ".cm-lineNumbers .cm-gutterElement": { minWidth: "2.75rem", padding: "0 0.75rem 0 0.5rem" },
    "&.cm-focused .cm-matchingBracket": { background: "var(--fill-strong)" },
    "&.cm-focused .cm-nonmatchingBracket": { background: "none" },
  }),
  syntaxHighlighting(HighlightStyle.define([
    { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: "var(--code-word)" },
    { tag: [tags.string, tags.special(tags.string), tags.number, tags.bool, tags.null, tags.atom], color: "var(--code-value)" },
    { tag: tags.comment, color: "var(--quiet)" },
  ])),
];

/** Behind a word Tab goes on to the next stop, as in every editor. In front of the words, or with some picked, it indents the lines. */
const tabOn: StateCommand = ({ state, dispatch }) => {
  const [{ empty, head }] = state.selection.ranges;
  const line = state.doc.lineAt(head);
  const before = line.text.slice(0, head - line.from);
  if (state.selection.ranges.length > 1 || !empty || !before.trim()) return false;
  const step = getIndentUnit(state);
  const insert = state.facet(indentUnit) === "\t" ? "\t" : " ".repeat(step - (countColumn(before, state.tabSize) % step));
  dispatch(state.update(state.replaceSelection(insert), { scrollIntoView: true, userEvent: "input" }));
  return true;
};

/** The editor itself, kept apart so that only a coding round loads it. Esc, then Tab, leaves it. */
export default function CodeEditor({ autoFocus = false, value, onChange, language, step, onSend, labelledBy, describedBy }: {
  autoFocus?: boolean; value: string; onChange: (code: string) => void; language: string; step: string; onSend: () => void; labelledBy: string; describedBy: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const mode = useRef(new Compartment());
  const focuses = useRef(autoFocus);
  const latest = useRef({ value, onChange, onSend });
  latest.current = { value, onChange, onSend };

  useEffect(() => {
    const send = () => { latest.current.onSend(); return true; };
    const editor = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: "",
        extensions: [
          Prec.highest(keymap.of([{ key: "Mod-Enter", run: send }])),
          lineNumbers(), history(), indentOnInput(), bracketMatching(), closeBrackets(), EditorState.tabSize.of(4), look, mode.current.of([]),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, { key: "Tab", run: tabOn }, indentWithTab]),
          EditorView.contentAttributes.of({ "aria-labelledby": labelledBy, "aria-describedby": describedBy }),
          EditorView.updateListener.of((update) => {
            const text = update.state.doc.toString();
            // Text that was put here is not saved again: it would write over a draft that is still being read.
            if (update.docChanged && text !== latest.current.value) latest.current.onChange(text);
          }),
        ],
      }),
    });
    view.current = editor;
    // Not when they have gone somewhere else since. A finger presses the box itself.
    if (focuses.current && (document.activeElement ?? document.body).matches("body, h1, h2") && !window.matchMedia("(width < 40rem), (pointer: coarse)").matches) editor.focus();
    return () => editor.destroy();
  }, [labelledBy, describedBy]);

  // A saved draft, the code to start from, or an empty box after sending: anything that did not come from typing.
  useEffect(() => {
    const { state } = view.current!;
    if (value !== state.doc.toString()) view.current!.dispatch({ changes: { from: 0, to: state.doc.length, insert: value }, annotations: Transaction.addToHistory.of(false) });
  }, [value, labelledBy, describedBy]);

  useEffect(() => {
    let current = true;
    const use = (parser?: StreamParser<unknown>) => current && view.current!.dispatch({ effects: mode.current.reconfigure([indentUnit.of(step), parser ? StreamLanguage.define(parser) : []]) });
    use();
    PARSERS[language]?.().then(use);
    return () => { current = false; };
  }, [language, step, labelledBy, describedBy]);

  return <div ref={box} />;
}
