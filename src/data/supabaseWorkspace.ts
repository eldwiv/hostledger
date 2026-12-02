import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkspaceApi } from './remoteStore';

/** The Customer API: the signed-in host's own workspaces row, through Supabase with Row Level Security. */
export function supabaseWorkspaceApi(client: SupabaseClient, accountId: string): WorkspaceApi {
  return {
    async fetch() {
      const { data, error } = await client.from('workspaces').select('data, updated_at').eq('account_id', accountId).maybeSingle();
      if (error) throw error;
      return data ? { data: data.data as unknown, updatedAt: data.updated_at as string } : null;
    },
    async update(doc, expectedUpdatedAt) {
      const { data, error } = await client
        .from('workspaces')
        .update({ data: doc })
        .eq('account_id', accountId)
        .eq('updated_at', expectedUpdatedAt)
        .select('updated_at');
      if (error) throw error;
      return data.length === 1 ? (data[0].updated_at as string) : null;
    },
  };
}
