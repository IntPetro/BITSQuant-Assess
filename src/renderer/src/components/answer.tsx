import { useState } from "react";
import type { Draft, Question } from "../../../shared/types";
import { MathText } from "./math";
const hints = {
  single: "Choose one.",
  multiple: "Choose all that apply.",
  numerical: "Enter a number, such as 0.25 or -3.",
  short: "Write a short answer.",
  long: "Write your answer.",
};
const number = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
function NumberAnswer({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const clean = text.trim().replace("−", "-");
  const valid =
    !clean || (number.test(clean) && Number.isFinite(Number(clean)));
  return (
    <>
      <input
        className="number"
        type="text"
        inputMode="decimal"
        aria-label="Your answer"
        aria-invalid={!valid}
        aria-describedby="answer-hint"
        autoComplete="off"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const next = e.target.value.trim().replace("−", "-");
          onChange(
            number.test(next) && Number.isFinite(Number(next))
              ? Number(next)
              : null,
          );
        }}
      />
      {!valid && (
        <p className="field-error" role="alert">
          That isn’t a number yet, so it hasn’t been saved. Write fractions as
          decimals.
        </p>
      )}
    </>
  );
}
export function Answer({
  question,
  draft,
  onChange,
}: {
  question: Question;
  draft: Draft;
  onChange: (change: Partial<Draft>) => void;
}) {
  const { type } = question,
    { value } = draft;
  return (
    <fieldset className="answer" aria-describedby="prompt">
      <legend id="answer-hint">{hints[type]}</legend>
      {type === "single" || type === "multiple" ? (
        <div className="options">
          {question.options.map((option, i) => {
            const chosen =
              type === "single"
                ? value === option.id
                : Array.isArray(value) && value.includes(option.id);
            return (
              <label
                key={option.id}
                className={`option ${type} ${chosen ? "chosen" : ""}`}
              >
                <input
                  type={type === "single" ? "radio" : "checkbox"}
                  name={question.id}
                  checked={chosen}
                  onChange={() => {
                    const all = Array.isArray(value) ? value : [];
                    onChange({
                      value:
                        type === "single"
                          ? option.id
                          : chosen
                            ? all.filter((v) => v !== option.id)
                            : [...all, option.id],
                    });
                  }}
                />
                <span className="letter" aria-hidden="true">
                  {String.fromCharCode(65 + i)}
                </span>
                <MathText inline text={option.label} />
              </label>
            );
          })}
        </div>
      ) : type === "numerical" ? (
        <NumberAnswer
          value={typeof value === "number" ? value : null}
          onChange={(v) => onChange({ value: v })}
        />
      ) : (
        <textarea
          aria-label="Your answer"
          rows={type === "long" ? 12 : 4}
          maxLength={20000}
          spellCheck={false}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange({ value: e.target.value || null })}
        />
      )}
    </fieldset>
  );
}
