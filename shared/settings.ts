import { defineSettings } from "@getpaseo/plugin";
import { pluginSettingsSchema } from "./schema";

export const pluginSettingsDefinition = defineSettings({
  id: "config",
  scope: "host",
  version: 1,
  schema: pluginSettingsSchema,
  migrate(values, fromVersion) {
    if (fromVersion < 1 && (values === null || values === undefined)) {
      return {};
    }
    return values;
  },
});
