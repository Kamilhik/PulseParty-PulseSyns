import type { Track } from "./protocol.js";

/** Native players may return either trackId or trackId:albumId for one song. */
export function sameTrack(a: Track | null, b: Track | null): boolean {
  if (!a || !b) return a === b;
  const [idA, encodedAlbumA] = a.trackId.split(":");
  const [idB, encodedAlbumB] = b.trackId.split(":");
  const albumA = a.albumId ?? encodedAlbumA, albumB = b.albumId ?? encodedAlbumB;
  return idA === idB && (!albumA || !albumB || albumA === albumB);
}
