import { part, plural, useGT } from "gt-react";

import { Checkbox } from "./ui/checkbox";

export function WorktreeCleanupOption({
  names,
  onCheckedChange,
}: {
  readonly names: ReadonlyArray<string>;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  const gt = useGT();
  const count = names.length;
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm">
      <span className="mt-0.5 flex">
        <Checkbox onCheckedChange={onCheckedChange} />
      </span>
      <span className="min-w-0 wrap-anywhere text-muted-foreground">
        <span className="block font-medium text-foreground">
          {count === 1
            ? gt`Also delete worktree "${{ name: names[0]! }}"`
            : gt`${plural(
                { count },
                {
                  one: part`Also delete ${{ count }} worktree`,
                  other: part`Also delete ${{ count }} worktrees`,
                },
              )}`}
        </span>
        {count === 1
          ? gt`No other thread uses it. Uncommitted changes in it are lost.`
          : gt`No other thread uses them. Uncommitted changes in them are lost.`}
        {count > 1 ? <span className="block whitespace-pre-line">{names.join("\n")}</span> : null}
      </span>
    </label>
  );
}
