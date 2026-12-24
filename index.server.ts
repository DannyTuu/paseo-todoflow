import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerServer } from "./server/handlers";

export default function contribute(server: PluginServerContext) {
  return registerServer(server);
}
