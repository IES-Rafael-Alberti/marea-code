import {
  DEFAULT_COMPACTION_PERCENT,
  MATERIALS_WARNING_PERCENT,
  MAX_COMPACTION_PERCENT,
  MIN_COMPACTION_PERCENT,
  type TeachingMaterials,
  type TeachingSettings,
} from "@marea/protocol";

import type { TeachingMessages } from "./teaching-messages.js";

/** Every selectable share, in steps of five. */
function percentages(): readonly number[] {
  const count = (MAX_COMPACTION_PERCENT - MIN_COMPACTION_PERCENT) / 5 + 1;
  return Array.from({ length: count }, (_, index) => MIN_COMPACTION_PERCENT + index * 5);
}

/** The teacher's share of the model context window at which sessions are compacted. */
export function CompactionField({
  settings,
  messages: m,
  edit,
}: {
  readonly settings: TeachingSettings;
  readonly messages: TeachingMessages;
  readonly edit: (settings: TeachingSettings) => void;
}) {
  return (
    <label>
      {m.compactionLabel}
      <select
        value={settings.compactionPercent ?? DEFAULT_COMPACTION_PERCENT}
        onChange={(event) => {
          edit({ ...settings, compactionPercent: Number(event.currentTarget.value) });
        }}
      >
        {percentages().map((percent) => (
          <option key={percent} value={percent}>
            {percent} %
          </option>
        ))}
      </select>
      <span className="teaching-note">{m.compactionHelp}</span>
    </label>
  );
}

/** What every model request reserves besides the prompt: framing and the default output. */
const REQUEST_RESERVE_TOKENS = 4096 + 8192;

/**
 * Saved materials against 25% of the model context window. Above it the teacher is warned and
 * sessions compact sooner; materials that leave no room for a request make every session fail
 * with that model. Saving is never blocked.
 */
export function MaterialsNotice({
  materials,
  locale,
  messages: m,
}: {
  readonly materials: TeachingMaterials | undefined;
  readonly locale: string;
  readonly messages: TeachingMessages;
}) {
  if (materials === undefined) return null;
  const limit = Math.floor((materials.contextWindowTokens * MATERIALS_WARNING_PERCENT) / 100);
  const format = new Intl.NumberFormat(locale);
  return (
    <div className="teaching-materials">
      <p className="teaching-note">
        {m.materialsUsage(
          format.format(materials.tokens),
          format.format(limit),
          format.format(materials.contextWindowTokens),
        )}
      </p>
      {materials.tokens + REQUEST_RESERVE_TOKENS > materials.contextWindowTokens ? (
        <p role="alert" className="teaching-materials-blocking">
          <strong>{m.materialsTooLarge}</strong>
        </p>
      ) : (
        materials.tokens > limit && <p role="alert">{m.materialsWarning}</p>
      )}
    </div>
  );
}
