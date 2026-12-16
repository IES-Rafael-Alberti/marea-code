import type { ReactNode } from "react";
import type { DashboardLocale } from "../messages.js";
import { ProfileShell, type ProfileRuntime } from "./profile-shell.js";
import { ClassSettings } from "./class-settings.js";
import { EducationalSettings } from "../modules/educational-insights/settings.js";
import { ServerSettingsView } from "../modules/server-settings/view.js";
import { StudentAccessView } from "../modules/external-access/student-access.js";
import { TeachingModule } from "../modules/teaching/teaching-module.js";
import type { TeachingModuleProperties } from "../modules/teaching/teaching-contracts.js";
import { SkillsWorkspace } from "../modules/skill-workspace/view.js";
import type { SkillAuthoringModuleProperties } from "../modules/skill-authoring/skill-authoring-contracts.js";
import {
  GovernanceModule,
  type GovernanceModuleProperties,
} from "../modules/governance/governance-module.js";
export function TeacherWorkspace({
  locale,
  profiles,
  languageControl,
  teaching,
  authoring,
  governance,
}: {
  readonly locale: DashboardLocale;
  readonly profiles: ProfileRuntime;
  readonly languageControl?: ReactNode;
  readonly teaching: Omit<TeachingModuleProperties, "locale"> | undefined;
  readonly authoring: Omit<SkillAuthoringModuleProperties, "locale"> | undefined;
  readonly governance: Omit<GovernanceModuleProperties, "locale"> | undefined;
}) {
  const selectedClassId = teaching?.state.classId ?? null;
  return (
    <ProfileShell
      locale={locale}
      runtime={profiles}
      classes={teaching?.state.classes ?? []}
      classBusy={teaching?.state.busy === true || authoring?.state.busy === true}
      hasClassDrafts={teaching?.state.dirty === true || authoring?.state.dirty === true}
      onClassChange={async (classId) => {
        await teaching?.controller.selectClass(classId);
        await teaching?.controller.confirmClassSwitch(true);
        await authoring?.controller.selectClass(classId);
        await authoring?.controller.confirmNavigation(true);
      }}
      settings={{
        language: languageControl,
        skills: (
          <SkillsWorkspace
            classId={selectedClassId}
            fetchRequest={profiles.fetch}
            locale={locale}
            teachingChanged={async () => {
              await teaching?.controller.reload();
            }}
          />
        ),
        classroom: (
          <ClassSettings
            locale={locale}
            content={{
              tutor: teaching && (
                <TeachingModule
                  locale={locale}
                  {...teaching}
                  classSelection={false}
                  showSkills={false}
                />
              ),
              access: (
                <StudentAccessView
                  locale={locale}
                  fetchRequest={profiles.fetch}
                  classId={selectedClassId}
                  administrator={governance?.state.access?.administrator === true}
                />
              ),
              features: (
                <EducationalSettings
                  key={`education:${selectedClassId ?? "none"}`}
                  classId={selectedClassId}
                  locale={locale}
                  fetchRequest={profiles.fetch}
                />
              ),
            }}
          />
        ),
        server: (
          <ServerSettingsView
            locale={locale}
            fetchRequest={profiles.fetch}
            classNames={Object.fromEntries(
              (teaching?.state.classes ?? []).map((item) => [item.classId, item.displayName]),
            )}
          />
        ),
        ...(governance?.state.access?.administrator === true
          ? { administration: <GovernanceModule locale={locale} {...governance} /> }
          : {}),
      }}
    />
  );
}
