/**
 * Database types for the `membership` schema.
 *
 * HAND-WRITTEN to match supabase/migrations/*.sql (init + data foundation + foundation fixes + org invites). Text columns with a
 * CHECK (status, role, ...) are typed as string unions here; `supabase gen types` would emit
 * plain `string` for them. Keep this file in sync with every migration, or regenerate:
 *
 *   npx supabase gen types typescript --project-id <project-ref> --schema membership > src/lib/supabase/types.ts
 *   # or, against a local stack: npx supabase gen types typescript --local --schema membership > src/lib/supabase/types.ts
 *
 * If you regenerate, re-add the helper types at the bottom (Tables, TablesInsert, ...).
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type MemberStatus =
  | "applied"
  | "pending_payment"
  | "active"
  | "grace"
  | "lapsed"
  | "suspended"
  | "rejected"
  | "archived";

export type OrgRole = "owner" | "admin" | "treasurer";

/** organizations.settings (missing keys are filled with defaults by a DB trigger). */
export type OrganizationSettings = {
  membership_year: "calendar" | "anniversary";
  grace_days: number;
  directory_enabled: boolean;
  plan: string;
};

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
      organizations: {
        Row: {
          id: string;
          slug: string;
          name: string;
          logo_path: string | null;
          primary_color: string | null;
          settings: OrganizationSettings;
          created_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          logo_path?: string | null;
          primary_color?: string | null;
          settings?: Partial<OrganizationSettings>;
          created_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          slug?: string;
          name?: string;
          logo_path?: string | null;
          primary_color?: string | null;
          settings?: OrganizationSettings;
          created_at?: string;
          created_by?: string | null;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          display_name: string | null;
          email: string | null;
          phone: string | null;
          photo_path: string | null;
          created_at: string;
        };
        Insert: {
          id: string;
          display_name?: string | null;
          email?: string | null;
          phone?: string | null;
          photo_path?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          display_name?: string | null;
          email?: string | null;
          phone?: string | null;
          photo_path?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      org_roles: {
        Row: {
          id: string;
          org_id: string;
          profile_id: string;
          role: OrgRole;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          profile_id: string;
          role: OrgRole;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          profile_id?: string;
          role?: OrgRole;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "org_roles_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "org_roles_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      membership_levels: {
        Row: {
          id: string;
          org_id: string;
          name: string;
          description: string | null;
          dues_centavos: number;
          period: "year" | "month" | "lifetime";
          approval: "auto" | "review";
          max_members: number | null;
          sort_order: number;
          active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          name: string;
          description?: string | null;
          dues_centavos?: number;
          period?: "year" | "month" | "lifetime";
          approval?: "auto" | "review";
          max_members?: number | null;
          sort_order?: number;
          active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          name?: string;
          description?: string | null;
          dues_centavos?: number;
          period?: "year" | "month" | "lifetime";
          approval?: "auto" | "review";
          max_members?: number | null;
          sort_order?: number;
          active?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "membership_levels_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      members: {
        Row: {
          id: string;
          org_id: string;
          profile_id: string | null;
          email: string;
          full_name: string;
          member_no: string | null;
          level_id: string;
          status: MemberStatus;
          joined_on: string | null;
          expires_on: string | null;
          directory_opt_in: boolean;
          // MEM-08-5: values shown in the directory besides the name (see DirectoryFieldKey).
          directory_fields: string[];
          batch: string | null;
          custom: Json;
          consent_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          profile_id?: string | null;
          email: string;
          full_name: string;
          member_no?: string | null;
          level_id: string;
          status?: MemberStatus;
          joined_on?: string | null;
          expires_on?: string | null;
          directory_opt_in?: boolean;
          directory_fields?: string[];
          batch?: string | null;
          custom?: Json;
          consent_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          profile_id?: string | null;
          email?: string;
          full_name?: string;
          member_no?: string | null;
          level_id?: string;
          status?: MemberStatus;
          joined_on?: string | null;
          expires_on?: string | null;
          directory_opt_in?: boolean;
          directory_fields?: string[];
          batch?: string | null;
          custom?: Json;
          consent_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "members_level_fk";
            columns: ["org_id", "level_id"];
            isOneToOne: false;
            referencedRelation: "membership_levels";
            referencedColumns: ["org_id", "id"];
          },
          {
            foreignKeyName: "members_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "members_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      member_status_history: {
        Row: {
          id: string;
          org_id: string;
          member_id: string;
          from_status: MemberStatus | null;
          to_status: MemberStatus;
          reason: string | null;
          changed_by: string | null;
          changed_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          member_id: string;
          from_status?: MemberStatus | null;
          to_status: MemberStatus;
          reason?: string | null;
          changed_by?: string | null;
          changed_at?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          member_id?: string;
          from_status?: MemberStatus | null;
          to_status?: MemberStatus;
          reason?: string | null;
          changed_by?: string | null;
          changed_at?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "member_status_history_changed_by_fkey";
            columns: ["changed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "member_status_history_member_fk";
            columns: ["org_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["org_id", "id"];
          },
          {
            foreignKeyName: "member_status_history_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      applications: {
        Row: {
          id: string;
          org_id: string;
          applicant_email: string;
          applicant_name: string;
          profile_id: string | null;
          level_id: string;
          member_id: string | null;
          answers: Json;
          documents: Json;
          status: "submitted" | "approved" | "rejected";
          reviewer_id: string | null;
          notes: string | null;
          decided_at: string | null;
          created_at: string;
          /** MEM-04-1: set by the DB on insert; immutable. */
          consent_at: string | null;
          privacy_notice_version: string | null;
          /** MEM-04-2: why auto-approve failed; written only by the database. */
          auto_approve_error: string | null;
        };
        Insert: {
          id?: string;
          org_id: string;
          applicant_email: string;
          applicant_name: string;
          profile_id?: string | null;
          level_id: string;
          member_id?: string | null;
          answers?: Json;
          documents?: Json;
          status?: "submitted" | "approved" | "rejected";
          reviewer_id?: string | null;
          notes?: string | null;
          decided_at?: string | null;
          created_at?: string;
          consent_at?: string | null;
          privacy_notice_version?: string | null;
          auto_approve_error?: string | null;
        };
        Update: {
          id?: string;
          org_id?: string;
          applicant_email?: string;
          applicant_name?: string;
          profile_id?: string | null;
          level_id?: string;
          member_id?: string | null;
          answers?: Json;
          documents?: Json;
          status?: "submitted" | "approved" | "rejected";
          reviewer_id?: string | null;
          notes?: string | null;
          decided_at?: string | null;
          created_at?: string;
          consent_at?: string | null;
          privacy_notice_version?: string | null;
          auto_approve_error?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "applications_level_fk";
            columns: ["org_id", "level_id"];
            isOneToOne: false;
            referencedRelation: "membership_levels";
            referencedColumns: ["org_id", "id"];
          },
          {
            foreignKeyName: "applications_member_fk";
            columns: ["org_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["org_id", "id"];
          },
          {
            foreignKeyName: "applications_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "applications_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "applications_reviewer_id_fkey";
            columns: ["reviewer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      custom_fields: {
        Row: {
          id: string;
          org_id: string;
          label: string;
          field_type: "text" | "choice" | "date" | "file";
          options: Json;
          required: boolean;
          show_in_directory: boolean;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          label: string;
          field_type: "text" | "choice" | "date" | "file";
          options?: Json;
          required?: boolean;
          show_in_directory?: boolean;
          sort_order?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          label?: string;
          field_type?: "text" | "choice" | "date" | "file";
          options?: Json;
          required?: boolean;
          show_in_directory?: boolean;
          sort_order?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "custom_fields_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      invoices: {
        Row: {
          id: string;
          org_id: string;
          member_id: string;
          invoice_no: string;
          amount_centavos: number;
          due_on: string;
          period_start: string | null;
          period_end: string | null;
          status: "open" | "paid" | "waived" | "void";
          waived_reason: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          member_id: string;
          invoice_no: string;
          amount_centavos: number;
          due_on: string;
          period_start?: string | null;
          period_end?: string | null;
          status?: "open" | "paid" | "waived" | "void";
          waived_reason?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          member_id?: string;
          invoice_no?: string;
          amount_centavos?: number;
          due_on?: string;
          period_start?: string | null;
          period_end?: string | null;
          status?: "open" | "paid" | "waived" | "void";
          waived_reason?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "invoices_member_fk";
            columns: ["org_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["org_id", "id"];
          },
          {
            foreignKeyName: "invoices_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      payments: {
        Row: {
          id: string;
          org_id: string;
          invoice_id: string;
          amount_centavos: number;
          method: "gcash" | "bank" | "cash";
          reference_no: string | null;
          proof_path: string | null;
          status: "pending" | "confirmed" | "rejected";
          confirmed_by: string | null;
          confirmed_at: string | null;
          created_at: string;
          // MEM-06-2: why the proof was rejected (set by reject_payment()).
          rejected_reason: string | null;
        };
        Insert: {
          id?: string;
          org_id: string;
          invoice_id: string;
          amount_centavos: number;
          method: "gcash" | "bank" | "cash";
          reference_no?: string | null;
          proof_path?: string | null;
          status?: "pending" | "confirmed" | "rejected";
          confirmed_by?: string | null;
          confirmed_at?: string | null;
          created_at?: string;
          rejected_reason?: string | null;
        };
        Update: {
          id?: string;
          org_id?: string;
          invoice_id?: string;
          amount_centavos?: number;
          method?: "gcash" | "bank" | "cash";
          reference_no?: string | null;
          proof_path?: string | null;
          status?: "pending" | "confirmed" | "rejected";
          confirmed_by?: string | null;
          confirmed_at?: string | null;
          created_at?: string;
          rejected_reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "payments_confirmed_by_fkey";
            columns: ["confirmed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_invoice_fk";
            columns: ["org_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["org_id", "id"];
          },
          {
            foreignKeyName: "payments_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      receipts: {
        Row: {
          id: string;
          org_id: string;
          payment_id: string;
          receipt_no: string;
          pdf_path: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          payment_id: string;
          receipt_no: string;
          pdf_path?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          payment_id?: string;
          receipt_no?: string;
          pdf_path?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "receipts_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "receipts_payment_fk";
            columns: ["org_id", "payment_id"];
            isOneToOne: false;
            referencedRelation: "payments";
            referencedColumns: ["org_id", "id"];
          },
        ];
      };
      announcements: {
        Row: {
          id: string;
          org_id: string;
          subject: string;
          body: string;
          segment: Json;
          scheduled_for: string | null;
          sent_at: string | null;
          created_by: string | null;
          created_at: string;
          /** MEM-09-2: set by send_announcement(); null for drafts (and for seeded sample rows). */
          recipient_count: number | null;
          sent_by: string | null;
        };
        Insert: {
          id?: string;
          org_id: string;
          subject: string;
          body: string;
          segment?: Json;
          scheduled_for?: string | null;
          sent_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          recipient_count?: number | null;
          sent_by?: string | null;
        };
        Update: {
          id?: string;
          org_id?: string;
          subject?: string;
          body?: string;
          segment?: Json;
          scheduled_for?: string | null;
          sent_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          recipient_count?: number | null;
          sent_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "announcements_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "announcements_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      outbox: {
        Row: {
          id: string;
          org_id: string;
          to_email: string;
          template: string;
          payload: Json;
          status: "queued" | "sent" | "failed";
          sent_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          to_email: string;
          template: string;
          payload?: Json;
          status?: "queued" | "sent" | "failed";
          sent_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          to_email?: string;
          template?: string;
          payload?: Json;
          status?: "queued" | "sent" | "failed";
          sent_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "outbox_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      // Officer invitations. Clients cannot insert/update/delete: write with rpc("invite_officer", ...) and
      // rpc("claim_my_invitations"). Owners and admins of the org can read them.
      org_invites: {
        Row: {
          id: string;
          org_id: string;
          email: string;
          role: OrgRole;
          invited_by: string | null;
          created_at: string;
          accepted_at: string | null;
          accepted_by: string | null;
        };
        Insert: {
          id?: string;
          org_id: string;
          email: string;
          role: OrgRole;
          invited_by?: string | null;
          created_at?: string;
          accepted_at?: string | null;
          accepted_by?: string | null;
        };
        Update: {
          id?: string;
          org_id?: string;
          email?: string;
          role?: OrgRole;
          invited_by?: string | null;
          created_at?: string;
          accepted_at?: string | null;
          accepted_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "org_invites_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "org_invites_invited_by_fkey";
            columns: ["invited_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "org_invites_accepted_by_fkey";
            columns: ["accepted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      // Append-only. Clients cannot insert/update/delete: write with rpc("log_audit", ...).
      audit_log: {
        Row: {
          id: string;
          org_id: string;
          actor_id: string | null;
          action: string;
          target_table: string | null;
          target_id: string | null;
          before: Json | null;
          after: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          actor_id?: string | null;
          action: string;
          target_table?: string | null;
          target_id?: string | null;
          before?: Json | null;
          after?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          actor_id?: string | null;
          action?: string;
          target_table?: string | null;
          target_id?: string | null;
          before?: Json | null;
          after?: Json | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "audit_log_actor_id_fkey";
            columns: ["actor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "audit_log_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      org_counters: {
        Row: {
          org_id: string;
          name: "member_no" | "invoice_no" | "receipt_no";
          value: number;
          created_at: string;
        };
        Insert: {
          org_id: string;
          name: "member_no" | "invoice_no" | "receipt_no";
          value?: number;
          created_at?: string;
        };
        Update: {
          org_id?: string;
          name?: "member_no" | "invoice_no" | "receipt_no";
          value?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "org_counters_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      // MEM-07-1: renewal reminders queued by the daily job (one per member, expiry date and milestone).
      // Clients cannot insert/update/delete: only the renewal job functions write. Officers read.
      renewal_reminders: {
        Row: {
          id: string;
          org_id: string;
          member_id: string;
          expires_on: string;
          milestone: 30 | 7 | 0;
          days_left: number;
          sent_on: string;
          invoice_id: string | null;
          outbox_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          member_id: string;
          expires_on: string;
          milestone: 30 | 7 | 0;
          days_left: number;
          sent_on: string;
          invoice_id?: string | null;
          outbox_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          member_id?: string;
          expires_on?: string;
          milestone?: 30 | 7 | 0;
          days_left?: number;
          sent_on?: string;
          invoice_id?: string | null;
          outbox_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "renewal_reminders_member_fk";
            columns: ["org_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "members";
            referencedColumns: ["org_id", "id"];
          },
          {
            foreignKeyName: "renewal_reminders_invoice_fk";
            columns: ["org_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["org_id", "id"];
          },
          {
            foreignKeyName: "renewal_reminders_outbox_fk";
            columns: ["org_id", "outbox_id"];
            isOneToOne: false;
            referencedRelation: "outbox";
            referencedColumns: ["org_id", "id"];
          },
        ];
      };
      // MEM-07-1: one row per org per renewal job run. Written only by the job functions; officers read.
      renewal_runs: {
        Row: {
          id: string;
          org_id: string;
          run_on: string;
          trigger: "schedule" | "manual";
          run_by: string | null;
          invoices_created: number;
          reminders_queued: number;
          /** MEM-07-2: members moved to grace / lapsed by this run. */
          moved_to_grace: number;
          lapsed: number;
          failures: number;
          failure_details: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          run_on: string;
          trigger: "schedule" | "manual";
          run_by?: string | null;
          invoices_created?: number;
          reminders_queued?: number;
          moved_to_grace?: number;
          lapsed?: number;
          failures?: number;
          failure_details?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          run_on?: string;
          trigger?: "schedule" | "manual";
          run_by?: string | null;
          invoices_created?: number;
          reminders_queued?: number;
          moved_to_grace?: number;
          lapsed?: number;
          failures?: number;
          failure_details?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "renewal_runs_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      // MEM-09-1: email templates per org (owners/admins write; platform admins read). Subject and
      // body may only use the merge fields {{name}}, {{level}}, {{expiry}}, {{amount}}, {{org}}.
      email_templates: {
        Row: {
          id: string;
          org_id: string;
          name: string;
          subject: string;
          body: string;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          name: string;
          subject: string;
          body: string;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          name?: string;
          subject?: string;
          body?: string;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "email_templates_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      // MEM-09-2: one row per member an announcement was sent to (subject/text as they read it).
      // Written only by send_announcement(); owners/admins, the member themselves and platform admins read.
      announcement_recipients: {
        Row: {
          org_id: string;
          announcement_id: string;
          member_id: string;
          outbox_id: string | null;
          subject: string;
          text: string;
          created_at: string;
        };
        Insert: {
          org_id: string;
          announcement_id: string;
          member_id: string;
          outbox_id?: string | null;
          subject: string;
          text: string;
          created_at?: string;
        };
        Update: {
          org_id?: string;
          announcement_id?: string;
          member_id?: string;
          outbox_id?: string | null;
          subject?: string;
          text?: string;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      public_organizations: {
        Row: {
          id: string;
          slug: string;
          name: string;
          logo_path: string | null;
          primary_color: string | null;
          directory_enabled: boolean;
          /** MEM-03-5: shown on the join page for the pro-rated first invoice. */
          membership_year: "calendar" | "anniversary";
        };
        Relationships: [];
      };
    };
    Functions: {
      is_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      has_org_role: {
        Args: { org: string; roles: OrgRole[] };
        Returns: boolean;
      };
      is_org_member: {
        Args: { org: string };
        Returns: boolean;
      };
      is_my_member: {
        Args: { member: string };
        Returns: boolean;
      };
      is_my_invoice: {
        Args: { invoice: string };
        Returns: boolean;
      };
      is_valid_status_transition: {
        Args: { from_status: string; to_status: string };
        Returns: boolean;
      };
      next_number: {
        Args: { org: string; counter: "member_no" | "invoice_no" | "receipt_no" };
        Returns: number;
      };
      create_organization: {
        Args: { org_slug: string; org_name: string };
        Returns: string;
      };
      change_member_status: {
        Args: { member: string; new_status: MemberStatus; reason?: string | null };
        Returns: undefined;
      };
      claim_my_memberships: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      invite_officer: {
        Args: { org: string; invitee_email: string; invitee_role: OrgRole };
        Returns: string;
      };
      claim_my_invitations: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      log_audit: {
        Args: {
          org_id: string;
          action: string;
          target_table?: string | null;
          target_id?: string | null;
          before?: Json | null;
          after?: Json | null;
        };
        Returns: string;
      };
      is_my_member_in_org: {
        Args: { org: string; member: string };
        Returns: boolean;
      };
      try_uuid: {
        Args: { value: string };
        Returns: string | null;
      };
      is_level_seat_status: {
        Args: { status: string };
        Returns: boolean;
      };
      set_level_order: {
        Args: { org: string; level_ids: string[] };
        Returns: undefined;
      };
      dues_collected_centavos: {
        Args: { org: string; period_start: string; period_end: string };
        Returns: number;
      };
      // MEM-10-2: officer dashboard reports (as_of defaults to today in Asia/Manila).
      dashboard_member_flow: {
        Args: { org: string; as_of?: string | null };
        Returns: { month: string; new_members: number; lapsed_members: number }[];
      };
      dashboard_retention: {
        Args: { org: string; as_of?: string | null };
        Returns: { window_start: string; window_end: string; due_members: number; renewed_members: number }[];
      };
      dashboard_dues_ageing: {
        Args: { org: string; as_of?: string | null };
        Returns: { bucket: "0-30" | "31-60" | "over-60"; invoice_count: number; total_centavos: number }[];
      };
      dashboard_assert_viewer: {
        Args: { org: string };
        Returns: undefined;
      };
      // MEM-04-2: owner/admin approve or reject. Returns ApplicationDecisionResult.
      review_application: {
        Args: { application: string; decision: "approve" | "reject"; notes?: string | null };
        Returns: Json;
      };
      member_no_prefix: {
        Args: { org_name: string };
        Returns: string;
      };
      // MEM-07-1: officers (owner/admin/treasurer) run today's (Manila) renewal job for their org.
      run_org_renewals: {
        Args: { org: string };
        Returns: Json;
      };
      // MEM-07-5: owner/admin queue one board reminder per member in a renewals board list
      // (today in Manila). Returns the number queued. 42501 for anyone else, 22023 for an unknown segment.
      send_renewal_board_reminders: {
        Args: { p_org: string; p_segment: "due" | "grace" | "lapsed" };
        Returns: number;
      };
      // MEM-07-5: pure rule, mirrors boardSegment() in src/lib/domain/renewals-board.ts.
      renewal_board_segment: {
        Args: { status: string; level_period: string; expires_on: string | null; lapsed_at: string | null; today: string };
        Returns: "due" | "grace" | "lapsed" | null;
      };
      // MEM-07-1: the daily all-org job. Service role / pg_cron only.
      run_renewals: {
        Args: { run_on?: string | null };
        Returns: Json;
      };
      renewal_milestone: {
        Args: { days_left: number };
        Returns: number | null;
      };
      // MEM-07-2: last day of the grace period (expiry + grace days). Mirrors graceEndsOn().
      grace_ends_on: {
        Args: { expires_on: string; grace_days: number };
        Returns: string;
      };
      // MEM-07-2: an org's grace days from its settings (0..365, default 30). Mirrors orgGraceDays().
      org_grace_days: {
        Args: { settings: Json };
        Returns: number;
      };
      renewal_period_end: {
        Args: { period_start: string; level_period: string; membership_year: string };
        Returns: string | null;
      };
      // MEM-03-5: first invoice amount (pro-rated for calendar-year yearly levels). Mirrors firstYearDues().
      first_year_dues_centavos: {
        Args: { dues: number; level_period: string; membership_year: string; join_date: string };
        Returns: number;
      };
      // MEM-08-2: public verify page. At most one row; anon may call it.
      verify_member: {
        // MEM-08-3: client_key = hex SHA-256 of the visitor IP; error VR001 after 30 lookups per
        // key per 10 minutes (membership.verify_rate_limits, no API access, so no table type).
        Args: { org_slug: string; member_number: string; client_key: string };
        Returns: { full_name: string; level_name: string; standing: "active" | "lapsed" }[];
      };
      // MEM-SEC: counts one attempt and returns false from the 11th in the same minute.
      // client_key = hex HMAC-SHA256 of the visitor IP (src/lib/rate-limit.ts). The counters live in
      // membership.rate_limits, which has no API access, so it has no table type.
      hit_rate_limit: {
        Args: { action: RateLimitAction; client_key: string };
        Returns: boolean;
      };
      // MEM-SEC: storage policy helper for the private org-logos bucket.
      is_current_org_logo: {
        Args: { object_name: string };
        Returns: boolean;
      };
      // MEM-04-5: custom fields builder. Owner/admin reorder; blocklist mirror of isGovernmentIdLabel().
      set_custom_field_order: {
        Args: { org: string; field_ids: string[] };
        Returns: undefined;
      };
      is_government_id_label: {
        Args: { label: string };
        Returns: boolean;
      };
      custom_field_label_key: {
        Args: { label: string };
        Returns: string;
      };
      // MEM-04-5: Storage RLS helper for applicant uploads (bucket custom-field-files).
      can_upload_application_file: {
        Args: { object_name: string };
        Returns: boolean;
      };
      // MEM-08-5: opt-in member directory, one page of 24. Null when the org has it off; the
      // result is parsed by parseDirectoryPage() in src/lib/domain/member-directory.ts.
      member_directory: {
        Args: { org_id: string; search?: string | null; level_id?: string | null; batch?: string | null; page?: number };
        Returns: Json | null;
      };
      public_directory: {
        Args: { org_slug: string; search?: string | null; level_id?: string | null; batch?: string | null; page?: number };
        Returns: Json | null;
      };
      // MEM-02-5: one page of the org's audit log, newest first (owner or platform admin only, 42501
      // otherwise). Keyset cursor: the last row's created_at and id.
      list_audit_log: {
        Args: { org: string; max_rows?: number; before_created_at?: string | null; before_id?: string | null };
        Returns: {
          id: string;
          created_at: string;
          actor_id: string | null;
          actor_name: string | null;
          actor_email: string | null;
          action: string;
          target_table: string | null;
          target_id: string | null;
          target_label: string | null;
          before: Json | null;
          after: Json | null;
        }[];
      };
      // MEM-06-1: owner/admin/treasurer issue an open invoice numbered from the org invoice_no
      // counter. 23505 (hint duplicate_period, details = existing invoice_no) when the member
      // already has an open/paid invoice for period_start. Returns {id, invoice_no}.
      issue_invoice: {
        Args: {
          org: string;
          member: string;
          amount_centavos: number;
          due_on: string;
          period_start: string;
          period_end?: string | null;
        };
        Returns: Json;
      };
      // MEM-06-1: member submits a pending gcash/bank payment for their own open invoice.
      // MEM-06-5: amount_centavos defaults to the balance and may not exceed it (hint
      // amount_exceeds_balance, details = balance). Errors carry a hint (see
      // submitPaymentErrorMessage()). Returns {id, status, invoice_no, amount_centavos, balance_centavos}.
      submit_payment: {
        Args: {
          invoice: string;
          method: "gcash" | "bank";
          reference_no: string;
          proof_path: string;
          amount_centavos?: number | null;
        };
        Returns: Json;
      };
      // MEM-06-2: owner/admin/treasurer confirms a pending payment: invoice paid, member
      // activated / extended, receipt OR-00001.. from the receipt_no counter, outbox + audit.
      // MEM-06-5: a partial payment keeps the invoice open; the one that settles it marks it paid.
      // Returns {payment_id, invoice_id, invoice_no, invoice_status, paid_centavos, balance_centavos,
      // receipt_id, receipt_no, member_status, expires_on}.
      confirm_payment: {
        Args: { payment: string };
        Returns: Json;
      };
      // MEM-06-2: reject a pending payment with a reason (3-500 chars); the invoice stays open.
      // Returns {payment_id, invoice_id, invoice_no, invoice_status}.
      reject_payment: {
        Args: { payment: string; reason: string };
        Returns: Json;
      };
      // MEM-06-2: waive an open invoice with a reason (3-500 chars); the member is extended like a
      // paid invoice. Returns {invoice_id, invoice_no, status, member_status, expires_on}.
      waive_invoice: {
        Args: { invoice: string; reason: string };
        Returns: Json;
      };
      // MEM-06-2: pure rule, mirrors membershipAfterPayment() in src/lib/domain/payments.ts.
      membership_after_payment: {
        Args: {
          status: string;
          joined_on: string | null;
          expires_on: string | null;
          period_start: string | null;
          period_end: string | null;
          level_period: string;
          membership_year: string | null;
          today: string;
        };
        Returns: { new_status: string; new_joined_on: string | null; new_expires_on: string | null }[];
      };
      // MEM-06-5: officers / platform admins. Invoices whose period starts in [from_date, to_date]
      // (due date when no period), at most 5 years, with the confirmed amount paid.
      payments_report: {
        Args: { org: string; from_date: string; to_date: string };
        Returns: {
          invoice_id: string;
          invoice_no: string;
          member_id: string;
          member_name: string;
          member_no: string | null;
          status: "open" | "paid" | "waived" | "void";
          amount_centavos: number;
          paid_centavos: number;
          period_start: string | null;
          period_end: string | null;
          due_on: string;
        }[];
      };
      // MEM-05-2: owner/admin/treasurer. Status (lifecycle rules, reason required when it
      // changes) and membership dates in one call; gives a member number when the status needs one.
      update_member_membership: {
        Args: {
          p_org: string;
          p_member: string;
          p_status: MemberStatus;
          p_reason: string | null;
          p_joined_on: string | null;
          p_expires_on: string | null;
        };
        Returns: Json;
      };
      // MEM-05-2: owner/admin. Inserts up to 1,000 validated CSV rows; one result per row.
      import_members: {
        Args: { p_org: string; p_rows: Json };
        Returns: Json;
      };
      // MEM-09-1: owner/admin. Renders a template for one member of the same org and queues one
      // outbox row (template "org.template"). Returns the outbox id.
      queue_template_email: {
        Args: { p_template: string; p_member: string };
        Returns: string;
      };
      render_merge_fields: {
        Args: { t: string; vals: Json };
        Returns: string;
      };
      email_template_unknown_fields: {
        Args: { t: string };
        Returns: string[];
      };
      // MEM-09-2: owner/admin. Sends a draft to its segment (one queued outbox row per member).
      // Returns the recipient count. 55000 already sent, 22023 foreign level / no recipients.
      send_announcement: {
        Args: { p_announcement: string };
        Returns: number;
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
export type Views<T extends keyof Schema["Views"]> = Schema["Views"][T]["Row"];
export type FunctionArgs<T extends keyof Schema["Functions"]> = Schema["Functions"][T]["Args"];
export type FunctionReturns<T extends keyof Schema["Functions"]> = Schema["Functions"][T]["Returns"];

/** MEM-SEC: actions limited by membership.hit_rate_limit() (10 attempts per visitor per minute). */
export type RateLimitAction = "sign_in_code" | "sign_in_verify" | "sign_in_google" | "join" | "directory_search";
