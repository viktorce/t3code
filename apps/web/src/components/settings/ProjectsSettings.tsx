import { EnvironmentId } from "@t3tools/contracts";

import { useEnvironments } from "../../state/environments";
import { useUnloadedShellEnvironmentIds } from "../../state/shell";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { SettingsScopeStatus, SettingsScopeUnavailable } from "./SettingsScopeStatus";
import {
  projectScopeMenuGroups,
  settingsScopeEnvironmentLabel,
  settingsScopeReconnectMessage,
} from "./settingsScopeAxis";

export function ProjectsSettings() {
  const { search: value, scope, groups } = useSettingsScope();
  const { environments } = useEnvironments();
  const unloadedIds = useUnloadedShellEnvironmentIds();
  const environment = environments.find((entry) => entry.environmentId === value.machine);
  // A disconnected environment that never loaded cannot prove the list is empty.
  const unloaded = (environment ? [environment] : environments).filter((entry) =>
    unloadedIds.has(entry.environmentId),
  );
  const unavailable = scope.kind === "unavailable" ? <SettingsScopeUnavailable /> : null;
  // Keep the panel mounted so it can follow members when regrouping changes the project key.
  const projectScope =
    scope.kind === "project" ||
    scope.kind === "checkout" ||
    (scope.kind === "unavailable" &&
      (scope.reason === "project-missing" || scope.reason === "checkout-missing"));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {value.project && projectScope ? (
        <ProjectSettingsPanel
          projectKey={value.project}
          environmentId={value.machine ? EnvironmentId.make(value.machine) : null}
          checkoutKey={value.checkout ?? null}
          unavailable={unavailable}
        />
      ) : unavailable ? (
        unavailable
      ) : projectScopeMenuGroups(groups, value).length === 0 ? (
        unloaded.length > 0 ? (
          <SettingsScopeStatus
            message={settingsScopeReconnectMessage(unloaded, environments)}
            action="reconnect"
          />
        ) : (
          <SettingsScopeStatus
            message={
              environment
                ? `No projects on ${settingsScopeEnvironmentLabel(environment, environments)}.`
                : "No projects yet."
            }
            action="add-project"
          />
        )
      ) : (
        <SettingsScopeNotice target="project">
          Choose a project to manage its name, icon, new-thread defaults, actions and checkouts.
        </SettingsScopeNotice>
      )}
    </div>
  );
}
