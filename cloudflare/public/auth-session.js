export const LOGOUT_MARKER='mk-explicit-logout';

// A user may belong to several Supabase projects. Log out of every local
// session and clear the exact persisted keys even if one network call fails.
export async function logoutEveryProject(projects,storage){
  const results=await Promise.allSettled(projects.map(async project=>project.client.auth.signOut({scope:'local'})));
  for(const project of projects)storage.removeItem(`mk-auth-${project.id}`);
  return results.flatMap((result,index)=>result.status==='rejected'?[`${projects[index].name||projects[index].id}: ${result.reason?.message||result.reason}`]:result.value?.error?[`${projects[index].name||projects[index].id}: ${result.value.error.message}`]:[]);
}
