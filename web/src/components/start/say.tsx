"use client";

import { AnswerBox } from "@/components/interviews/answer-box";
import { useDictation } from "@/components/interviews/use-dictation";

/** The app's answer box, a line high until it has more in it. Enter sends, because most answers here are one line. */
export function Say({ label, placeholder, value, onChange, onSend, note, autoFocus, children }: { note?: boolean; autoFocus?: boolean; label: string; placeholder: string; value: string; onChange: (text: string) => void; onSend: () => void; children: (finish: () => void) => React.ReactNode }) {
  const dictation = useDictation(onChange);
  return (
    <div
      onKeyDownCapture={(event) => {
        if (!(event.target instanceof HTMLTextAreaElement) || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (dictation.listening) return;
        dictation.finish();
        onSend();
      }}
    >
      <AnswerBox label={label} placeholder={placeholder} value={value} onChange={onChange} dictation={dictation} note={note} autoFocus={autoFocus} className="field-sizing-content max-h-64 min-h-11 resize-none">{children(dictation.finish)}</AnswerBox>
    </div>
  );
}
