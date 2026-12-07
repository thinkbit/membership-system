/**
 * Database types for the `membership` schema.
 *
 * PLACEHOLDER written by hand to match supabase/migrations/*_init_membership_schema.sql.
 * After every migration, regenerate and commit this file:
 *
 *   npx supabase gen types typescript --project-id <project-ref> --schema membership > src/lib/supabase/types.ts
 *   # or, against a local stack: npx supabase gen types typescript --local --schema membership > src/lib/supabase/types.ts
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  membership: {
    Tables: {
      user_roles: {
        Row: {
          user_id: string;
          role: "admin" | "member";
          created_at: string;
        };
        Insert: {
          user_id: string;
          role: "admin" | "member";
          created_at?: string;
        };
        Update: {
          user_id?: string;
          role?: "admin" | "member";
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      is_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type Schema = Database["membership"];

export type Tables<T extends keyof Schema["Tables"]> = Schema["Tables"][T]["Row"];
export type TablesInsert<T extends keyof Schema["Tables"]> = Schema["Tables"][T]["Insert"];
export type TablesUpdate<T extends keyof Schema["Tables"]> = Schema["Tables"][T]["Update"];
