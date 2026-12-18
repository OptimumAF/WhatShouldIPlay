interface ProfileIdentity {
  id: string;
  name: string;
}

/** Imported profiles can have the same display name without sharing identity. */
export function profileDisplayName(profile: ProfileIdentity, profiles: readonly ProfileIdentity[]) {
  const name = profile.name.trim().toLowerCase();
  return profiles.some(other => other.id !== profile.id && other.name.trim().toLowerCase() === name)
    ? `${profile.name} · ${profile.id}` : profile.name;
}
