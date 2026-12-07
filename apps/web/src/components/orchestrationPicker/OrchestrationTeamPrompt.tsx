import { ComposerControl } from "../chat/ComposerControl";
import { Textarea } from "../ui/textarea";
import { COPY, named, type TeamConfig, type TeamRole } from "./orchestrationTeamMock";
import { setRolePrompt, setTeamPrompt } from "./orchestrationTeamState";

export type PromptScope = "team" | number;

function ScopeItem(props: { pressed: boolean; label: string; onClick: () => void }) {
  return (
    <ComposerControl
      size="xs"
      aria-pressed={props.pressed}
      onClick={props.onClick}
      className="w-full justify-start"
    >
      <span data-composer-control-label className="min-w-0 truncate">
        {props.label}
      </span>
    </ComposerControl>
  );
}

/** The team prompt and each role's prompt: a rail to pick one, and a field to edit it. */
export function OrchestrationTeamPrompt(props: {
  draft: TeamConfig;
  role: TeamRole | undefined;
  onScopeChange: (scope: PromptScope) => void;
}) {
  const { draft, role } = props;
  return (
    <div data-model-picker-content className="flex min-h-0 flex-1 max-sm:flex-col">
      <nav
        aria-label={COPY.promptScopes}
        className="flex w-36 shrink-0 flex-col gap-0.5 overflow-y-auto border-e border-border/70 p-2 max-sm:max-h-20 max-sm:w-full max-sm:border-e-0 max-sm:border-b"
      >
        <ScopeItem
          pressed={role === undefined}
          label={COPY.team}
          onClick={() => props.onScopeChange("team")}
        />
        {draft.roles.map((entry) => (
          <ScopeItem
            key={entry.id}
            pressed={entry.id === role?.id}
            label={named(entry.name)}
            onClick={() => props.onScopeChange(entry.id)}
          />
        ))}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5 p-3">
        <div className="flex min-w-0 items-baseline gap-2 text-xs">
          <span className="shrink-0 font-medium text-foreground">
            {role ? named(role.name) : COPY.teamPrompt}
          </span>
          <span className="min-w-0 truncate text-muted-foreground">
            {role ? COPY.rolePromptHint : COPY.teamPromptHint}
          </span>
        </div>
        {/* The field fills the pane; keyed so switching scope starts at the top of the new text. */}
        <div key={role?.id ?? "team"} className="flex min-h-0 flex-1">
          <Textarea
            size="sm"
            className="h-full"
            aria-label={role ? named(role.name) : COPY.teamPrompt}
            placeholder={role ? COPY.promptPlaceholder : undefined}
            value={role ? role.prompt : draft.prompt}
            onChange={(event) =>
              role
                ? setRolePrompt(role.id, event.currentTarget.value)
                : setTeamPrompt(event.currentTarget.value)
            }
          />
        </div>
      </div>
    </div>
  );
}
