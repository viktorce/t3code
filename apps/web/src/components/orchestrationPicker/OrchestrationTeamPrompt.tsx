import { COPY, TEAM_PROMPT_ID } from "./orchestrationTeamMock";
import { setTeamPrompt } from "./orchestrationTeamState";

/** The one prompt every role in the team receives. */
export function OrchestrationTeamPrompt(props: { teamId: string; prompt: string }) {
  return (
    <div data-model-picker-content className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-w-0 shrink-0 items-baseline gap-2 px-3 pt-2.5 pb-1 text-xs">
        <label htmlFor={TEAM_PROMPT_ID} className="shrink-0 font-medium text-foreground">
          {COPY.teamPrompt}
        </label>
        <span id={`${TEAM_PROMPT_ID}-hint`} className="min-w-0 truncate text-muted-foreground">
          {COPY.teamPromptHint}
        </span>
      </div>
      {/* A raw editor surface flush with the pane (10_web-ui.md), keyed so switching teams starts at the top. */}
      <textarea
        key={props.teamId}
        id={TEAM_PROMPT_ID}
        aria-describedby={`${TEAM_PROMPT_ID}-hint`}
        className="block min-h-0 w-full flex-1 resize-none overflow-y-auto overscroll-contain bg-transparent px-3 pt-1 pb-3 text-base text-foreground outline-none wrap-anywhere placeholder:text-placeholder focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:text-sm"
        placeholder={COPY.teamPromptPlaceholder}
        value={props.prompt}
        onChange={(event) => setTeamPrompt(event.currentTarget.value)}
      />
    </div>
  );
}
