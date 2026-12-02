export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      customer_shipping_addresses: {
        Row: {
          contact_name: string
          country: string
          created_at: string
          customer_id: number
          fax: string | null
          id: number
          phone: string | null
          postal_code: string | null
          state: string | null
          status: string
          street_address: string | null
          street_address_2: string | null
          suburb_city: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          contact_name: string
          country?: string
          created_at?: string
          customer_id: number
          fax?: string | null
          id?: never
          phone?: string | null
          postal_code?: string | null
          state?: string | null
          status?: string
          street_address?: string | null
          street_address_2?: string | null
          suburb_city?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          contact_name?: string
          country?: string
          created_at?: string
          customer_id?: number
          fax?: string | null
          id?: never
          phone?: string | null
          postal_code?: string | null
          state?: string | null
          status?: string
          street_address?: string | null
          street_address_2?: string | null
          suburb_city?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_shipping_addresses_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          abn_acn: string | null
          account_manager_id: string | null
          billing_country: string
          billing_postal_code: string | null
          billing_state: string | null
          billing_street_address: string | null
          billing_street_address_2: string | null
          billing_suburb_city: string | null
          company: string | null
          created_at: string
          created_by: string | null
          default_discount_percentage: number
          default_document_template: string
          default_invoice_terms: string
          default_shipping_address_id: number | null
          email: string
          fax: string | null
          first_name: string | null
          has_password: boolean
          id: number
          internal_note: string | null
          last_name: string | null
          middle_name: string | null
          phone: string | null
          secondary_emails: string | null
          updated_at: string
          user_group: string
          username: string
        }
        ComputedFields: never
        Insert: {
          abn_acn?: string | null
          account_manager_id?: string | null
          billing_country?: string
          billing_postal_code?: string | null
          billing_state?: string | null
          billing_street_address?: string | null
          billing_street_address_2?: string | null
          billing_suburb_city?: string | null
          company?: string | null
          created_at?: string
          created_by?: string | null
          default_discount_percentage?: number
          default_document_template?: string
          default_invoice_terms?: string
          default_shipping_address_id?: number | null
          email: string
          fax?: string | null
          first_name?: string | null
          has_password?: boolean
          id?: never
          internal_note?: string | null
          last_name?: string | null
          middle_name?: string | null
          phone?: string | null
          secondary_emails?: string | null
          updated_at?: string
          user_group?: string
          username: string
        }
        Update: {
          abn_acn?: string | null
          account_manager_id?: string | null
          billing_country?: string
          billing_postal_code?: string | null
          billing_state?: string | null
          billing_street_address?: string | null
          billing_street_address_2?: string | null
          billing_suburb_city?: string | null
          company?: string | null
          created_at?: string
          created_by?: string | null
          default_discount_percentage?: number
          default_document_template?: string
          default_invoice_terms?: string
          default_shipping_address_id?: number | null
          email?: string
          fax?: string | null
          first_name?: string | null
          has_password?: boolean
          id?: never
          internal_note?: string | null
          last_name?: string | null
          middle_name?: string | null
          phone?: string | null
          secondary_emails?: string | null
          updated_at?: string
          user_group?: string
          username?: string
        }
        Relationships: [
          {
            foreignKeyName: "customers_account_manager_id_fkey"
            columns: ["account_manager_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_default_shipping_address_id_fkey"
            columns: ["default_shipping_address_id"]
            isOneToOne: false
            referencedRelation: "customer_shipping_addresses"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          email: string
          full_name: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          full_name?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      list_account_managers: {
        Args: Record<PropertyKey, never>
        Returns: {
          email: string
          full_name: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
        }[]
      }
      set_customer_password_hash: {
        Args: { p_customer_id: number; p_password_hash: string }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "superadmin" | "sales"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["superadmin", "sales"],
    },
  },
} as const
