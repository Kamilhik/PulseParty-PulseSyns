import type { AddonApi } from "@pulsesync/addon-sdk";

/** Only the capabilities used by the shared room client, without a host runtime. */
export type PartyApi = {
  user: Pick<AddonApi["user"], "getLogin">;
  storage: Pick<AddonApi["storage"], "get" | "set" | "remove">;
  net: Pick<AddonApi["net"], "fetch">;
  player: Pick<AddonApi["player"], "getSnapshot" | "onChange">;
  client: Pick<AddonApi["client"], "playTrackById" | "setProgress" | "next" | "previous" | "togglePlayPause">;
  modSettings?: AddonApi["modSettings"];
};
