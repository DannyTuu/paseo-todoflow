import { defineSettings } from "@getpaseo/plugin";
import { migrateLegacySettingsInput, pluginSettingsSchema } from "./schema";

export const pluginSettingsDefinition = defineSettings({
  id: "config",
  scope: "host",
  version: 2,
  schema: pluginSettingsSchema,
  migrate(values, fromVersion) {
    if (fromVersion < 1 && (values === null || values === undefined)) {
      return {};
    }
    if (fromVersion < 2) {
      return migrateLegacySettingsInput(values);
    }
    return values;
  },
});
