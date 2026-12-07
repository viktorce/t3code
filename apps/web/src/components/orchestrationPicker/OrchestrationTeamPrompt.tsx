import { InputGroup } from "../ui/input-group";
import { Textarea } from "../ui/textarea";
import { COPY } from "./orchestrationTeamMock";
import { setTeamPrompt } from "./orchestrationTeamState";

/** The one prompt every role in the team receives. */
export function OrchestrationTeamPrompt(props: { teamId: string; prompt: string }) {
  return (
    <div data-model-picker-content className="flex min-h-0 flex-1 flex-col gap-1.5 p-3">
      <div className="flex min-w-0 items-baseline gap-2 text-xs">
        <span className="shrink-0 font-medium text-foreground">{COPY.teamPrompt}</span>
        <span className="min-w-0 truncate text-muted-foreground">{COPY.teamPromptHint}</span>
      </div>
      {/* Keyed so switching teams starts at the top of the new text. */}
      <div key={props.teamId} className="flex min-h-0 flex-1">
        <InputGroup className="items-stretch">
          <Textarea
            size="sm"
            aria-label={COPY.teamPrompt}
            value={props.prompt}
            onChange={(event) => setTeamPrompt(event.currentTarget.value)}
          />
        </InputGroup>
      </div>
    </div>
  );
}
