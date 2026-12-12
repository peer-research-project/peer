"use client";

// 2-B5-04: what stands where the answers would be when the reader's model was asked and did not finish.
// Honest over silent: it says what happened and offers one retry. It never shows an answer of any kind; the
// cause of the failure is in the page's availability sentence (`MODEL_FAILED_BY`), which this sits under.

import { MODEL_RETRY } from "./copy";

export function ModelRetry({
  hasQuestion,
  onRetry,
}: {
  /** The reader asked a question: the line says that question went unanswered. Otherwise only the retry stands. */
  hasQuestion: boolean;
  onRetry: () => void;
}) {
  return (
    <div data-model-retry="" role="status" className="mt-4 flex flex-wrap items-center gap-3">
      {hasQuestion && <p className="font-mono text-caption text-text-muted">{MODEL_RETRY.questionUnanswered}</p>}
      <button
        type="button"
        onClick={onRetry}
        className="annotation rounded-full bg-action-orange px-4 py-2 text-action-foreground transition-colors hover:bg-action-orange-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action-focus [@media(hover:none)]:min-h-11"
      >
        {MODEL_RETRY.tryAgain}
      </button>
    </div>
  );
}

/** Ruling 18 (round 4): the reader asked, and the report holds no usable entry for these questions. Each is shown
 * with the plain line, then the same "Try again" the failure path offers. Never an answer. Without `onRetry` the
 * questions were never put to the model (abstract-only request): the line says so and there is nothing to retry. */
export function UnansweredQuestions({ questions, onRetry }: { questions: readonly string[]; onRetry?: () => void }) {
  if (questions.length === 0) return null;
  return (
    <div data-unanswered-questions="" role="status" className="mt-4 space-y-3">
      {questions.map((question, index) => (
        <div key={`${index}:${question}`}>
          <p className="font-reading text-lead leading-[1.6] text-heading reading-justify">{question}</p>
          <p className="font-mono text-caption text-text-muted mt-2">{onRetry ? MODEL_RETRY.notAnswered : MODEL_RETRY.notAsked}</p>
        </div>
      ))}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="annotation rounded-full bg-action-orange px-4 py-2 text-action-foreground transition-colors hover:bg-action-orange-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action-focus [@media(hover:none)]:min-h-11"
        >
          {MODEL_RETRY.tryAgain}
        </button>
      )}
    </div>
  );
}
