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
      brochures: {
        Row: {
          brand: string
          category: string
          content_type: string
          created_at: string
          description: string
          file_name: string
          file_path: string
          file_size: number
          file_url: string
          id: number
          is_active: boolean
          linked_skus: string[]
          tags: string[]
          thumbnail_path: string | null
          thumbnail_url: string | null
          title: string
          updated_at: string
          updated_by: string | null
          uploaded_by: string | null
          uploaded_by_name: string | null
        }
        ComputedFields: never
        Insert: {
          brand?: string
          category?: string
          content_type: string
          created_at?: string
          description?: string
          file_name: string
          file_path: string
          file_size: number
          file_url: string
          id?: never
          is_active?: boolean
          linked_skus?: string[]
          tags?: string[]
          thumbnail_path?: string | null
          thumbnail_url?: string | null
          title: string
          updated_at?: string
          updated_by?: string | null
          uploaded_by?: string | null
          uploaded_by_name?: string | null
        }
        Update: {
          brand?: string
          category?: string
          content_type?: string
          created_at?: string
          description?: string
          file_name?: string
          file_path?: string
          file_size?: number
          file_url?: string
          id?: never
          is_active?: boolean
          linked_skus?: string[]
          tags?: string[]
          thumbnail_path?: string | null
          thumbnail_url?: string | null
          title?: string
          updated_at?: string
          updated_by?: string | null
          uploaded_by?: string | null
          uploaded_by_name?: string | null
        }
        Relationships: []
      }
      company_profile: {
        Row: {
          abn_acn: string
          company_name: string
          country: string
          created_at: string
          email: string
          id: boolean
          logo_path: string | null
          logo_url: string | null
          phone: string
          postal_code: string
          state: string
          street_address: string
          street_address_2: string
          suburb_city: string
          updated_at: string
          updated_by: string | null
          website: string
        }
        ComputedFields: never
        Insert: {
          abn_acn?: string
          company_name?: string
          country?: string
          created_at?: string
          email?: string
          id?: boolean
          logo_path?: string | null
          logo_url?: string | null
          phone?: string
          postal_code?: string
          state?: string
          street_address?: string
          street_address_2?: string
          suburb_city?: string
          updated_at?: string
          updated_by?: string | null
          website?: string
        }
        Update: {
          abn_acn?: string
          company_name?: string
          country?: string
          created_at?: string
          email?: string
          id?: boolean
          logo_path?: string | null
          logo_url?: string | null
          phone?: string
          postal_code?: string
          state?: string
          street_address?: string
          street_address_2?: string
          suburb_city?: string
          updated_at?: string
          updated_by?: string | null
          website?: string
        }
        Relationships: []
      }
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
      customer_sync_logs: {
        Row: {
          created_at: string
          id: number
          level: string
          maropost_customer_id: string | null
          message: string
          page: number | null
          sync_run_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          level: string
          maropost_customer_id?: string | null
          message: string
          page?: number | null
          sync_run_id: string
          username?: string | null
        }
        Update: {
          created_at?: string
          id?: never
          level?: string
          maropost_customer_id?: string | null
          message?: string
          page?: number | null
          sync_run_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_sync_logs_sync_run_id_fkey"
            columns: ["sync_run_id"]
            isOneToOne: false
            referencedRelation: "customer_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_sync_runs: {
        Row: {
          customers_deactivated: number
          customers_failed: number
          customers_fetched: number
          customers_imported: number
          customers_skipped: number
          customers_updated: number
          error_message: string | null
          finished_at: string | null
          id: string
          pages_fetched: number
          started_at: string
          started_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          customers_deactivated?: number
          customers_failed?: number
          customers_fetched?: number
          customers_imported?: number
          customers_skipped?: number
          customers_updated?: number
          error_message?: string | null
          finished_at?: string | null
          id?: string
          pages_fetched?: number
          started_at?: string
          started_by?: string | null
          status?: string
        }
        Update: {
          customers_deactivated?: number
          customers_failed?: number
          customers_fetched?: number
          customers_imported?: number
          customers_skipped?: number
          customers_updated?: number
          error_message?: string | null
          finished_at?: string | null
          id?: string
          pages_fetched?: number
          started_at?: string
          started_by?: string | null
          status?: string
        }
        Relationships: []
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
          is_active: boolean
          last_name: string | null
          last_sync_id: string | null
          maropost_customer_id: string | null
          maropost_last_synced_at: string | null
          maropost_linked: boolean
          maropost_sync_error: string | null
          maropost_sync_status: string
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
          is_active?: boolean
          last_name?: string | null
          last_sync_id?: string | null
          maropost_customer_id?: string | null
          maropost_last_synced_at?: string | null
          maropost_linked?: boolean
          maropost_sync_error?: string | null
          maropost_sync_status?: string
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
          is_active?: boolean
          last_name?: string | null
          last_sync_id?: string | null
          maropost_customer_id?: string | null
          maropost_last_synced_at?: string | null
          maropost_linked?: boolean
          maropost_sync_error?: string | null
          maropost_sync_status?: string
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
          {
            foreignKeyName: "customers_last_sync_id_fkey"
            columns: ["last_sync_id"]
            isOneToOne: false
            referencedRelation: "customer_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      email_settings: {
        Row: {
          created_at: string
          default_reply_to: string
          for_review_recipients: string[]
          id: boolean
          save_to_sent_items: boolean
          sender_email: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_reply_to?: string
          for_review_recipients?: string[]
          id?: boolean
          save_to_sent_items?: boolean
          sender_email?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          default_reply_to?: string
          for_review_recipients?: string[]
          id?: boolean
          save_to_sent_items?: boolean
          sender_email?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      maropost_created_products: {
        Row: {
          approved: boolean
          brand: string
          buy_price: number
          created_at: string
          created_by: string | null
          id: number
          image_url: string | null
          list_price: number
          markup_multiplier: number
          maropost_inventory_id: string | null
          maropost_payload: NonNullable<Json>
          maropost_response: NonNullable<Json>
          model: string
          order_id: number | null
          order_line_id: number | null
          product_id: number | null
          rrp: number
          sku: string
          supplier_id: string
          supplier_name: string
          tax_free: boolean
        }
        ComputedFields: never
        Insert: {
          approved?: boolean
          brand: string
          buy_price?: number
          created_at?: string
          created_by?: string | null
          id?: never
          image_url?: string | null
          list_price?: number
          markup_multiplier?: number
          maropost_inventory_id?: string | null
          maropost_payload?: NonNullable<Json>
          maropost_response?: NonNullable<Json>
          model: string
          order_id?: number | null
          order_line_id?: number | null
          product_id?: number | null
          rrp?: number
          sku: string
          supplier_id: string
          supplier_name?: string
          tax_free?: boolean
        }
        Update: {
          approved?: boolean
          brand?: string
          buy_price?: number
          created_at?: string
          created_by?: string | null
          id?: never
          image_url?: string | null
          list_price?: number
          markup_multiplier?: number
          maropost_inventory_id?: string | null
          maropost_payload?: NonNullable<Json>
          maropost_response?: NonNullable<Json>
          model?: string
          order_id?: number | null
          order_line_id?: number | null
          product_id?: number | null
          rrp?: number
          sku?: string
          supplier_id?: string
          supplier_name?: string
          tax_free?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "maropost_created_products_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maropost_created_products_order_line_id_fkey"
            columns: ["order_line_id"]
            isOneToOne: false
            referencedRelation: "order_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maropost_created_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      maropost_order_history: {
        Row: {
          created_at: string
          customer_email: string | null
          customer_id: number | null
          customer_username: string
          customer_username_lower: string | null
          date_placed: string
          grand_total: number
          id: number
          last_sync_id: string | null
          maropost_order_id: string
          order_status: string
          synced_at: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_email?: string | null
          customer_id?: number | null
          customer_username?: string
          customer_username_lower?: never
          date_placed: string
          grand_total?: number
          id?: never
          last_sync_id?: string | null
          maropost_order_id: string
          order_status?: string
          synced_at?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          customer_email?: string | null
          customer_id?: number | null
          customer_username?: string
          customer_username_lower?: never
          date_placed?: string
          grand_total?: number
          id?: never
          last_sync_id?: string | null
          maropost_order_id?: string
          order_status?: string
          synced_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "maropost_order_history_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maropost_order_history_last_sync_id_fkey"
            columns: ["last_sync_id"]
            isOneToOne: false
            referencedRelation: "order_history_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      maropost_order_history_lines: {
        Row: {
          created_at: string
          customer_id: number | null
          customer_username_lower: string
          date_placed: string
          id: number
          line_index: number
          line_total: number
          maropost_order_id: string
          order_history_id: number
          product_name: string
          qty: number
          sku: string
          sku_lower: string | null
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_id?: number | null
          customer_username_lower?: string
          date_placed: string
          id?: never
          line_index?: number
          line_total?: number
          maropost_order_id: string
          order_history_id: number
          product_name?: string
          qty?: number
          sku: string
          sku_lower?: never
          unit_price?: number
        }
        Update: {
          created_at?: string
          customer_id?: number | null
          customer_username_lower?: string
          date_placed?: string
          id?: never
          line_index?: number
          line_total?: number
          maropost_order_id?: string
          order_history_id?: number
          product_name?: string
          qty?: number
          sku?: string
          sku_lower?: never
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "maropost_order_history_lines_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maropost_order_history_lines_order_history_id_fkey"
            columns: ["order_history_id"]
            isOneToOne: false
            referencedRelation: "maropost_order_history"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_email_sync_state: {
        Row: {
          id: boolean
          last_error: string | null
          last_message_received_at: string
          last_poll_started_at: string | null
          last_polled_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          last_error?: string | null
          last_message_received_at?: string
          last_poll_started_at?: string | null
          last_polled_at?: string | null
          updated_at?: string
        }
        Update: {
          id?: boolean
          last_error?: string | null
          last_message_received_at?: string
          last_poll_started_at?: string | null
          last_polled_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      order_emails: {
        Row: {
          body_preview: string
          body_text: string
          cc_recipients: NonNullable<Json>
          conversation_root_id: string
          created_at: string
          from_email: string
          from_name: string | null
          graph_conversation_id: string
          graph_message_id: string | null
          has_attachments: boolean
          id: number
          internet_message_id: string
          mailbox_web_links: NonNullable<Json>
          order_id: number
          sent_at: string
          source_mailbox: string
          subject: string
          synced_at: string
          to_recipients: NonNullable<Json>
          web_link: string | null
        }
        ComputedFields: never
        Insert: {
          body_preview?: string
          body_text?: string
          cc_recipients?: NonNullable<Json>
          conversation_root_id?: string
          created_at?: string
          from_email?: string
          from_name?: string | null
          graph_conversation_id?: string
          graph_message_id?: string | null
          has_attachments?: boolean
          id?: never
          internet_message_id: string
          mailbox_web_links?: NonNullable<Json>
          order_id: number
          sent_at: string
          source_mailbox?: string
          subject?: string
          synced_at?: string
          to_recipients?: NonNullable<Json>
          web_link?: string | null
        }
        Update: {
          body_preview?: string
          body_text?: string
          cc_recipients?: NonNullable<Json>
          conversation_root_id?: string
          created_at?: string
          from_email?: string
          from_name?: string | null
          graph_conversation_id?: string
          graph_message_id?: string | null
          has_attachments?: boolean
          id?: never
          internet_message_id?: string
          mailbox_web_links?: NonNullable<Json>
          order_id?: number
          sent_at?: string
          source_mailbox?: string
          subject?: string
          synced_at?: string
          to_recipients?: NonNullable<Json>
          web_link?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_emails_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_history_logs: {
        Row: {
          actor_email: string | null
          actor_name: string | null
          actor_role: string | null
          actor_type: string
          actor_user_id: string | null
          category: string
          created_at: string
          description: string | null
          event_type: string
          id: number
          metadata: NonNullable<Json>
          occurred_at: string
          order_id: number
          severity: string
          title: string
        }
        ComputedFields: never
        Insert: {
          actor_email?: string | null
          actor_name?: string | null
          actor_role?: string | null
          actor_type?: string
          actor_user_id?: string | null
          category: string
          created_at?: string
          description?: string | null
          event_type: string
          id?: never
          metadata?: NonNullable<Json>
          occurred_at?: string
          order_id: number
          severity?: string
          title: string
        }
        Update: {
          actor_email?: string | null
          actor_name?: string | null
          actor_role?: string | null
          actor_type?: string
          actor_user_id?: string | null
          category?: string
          created_at?: string
          description?: string | null
          event_type?: string
          id?: never
          metadata?: NonNullable<Json>
          occurred_at?: string
          order_id?: number
          severity?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_history_logs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_history_sync_logs: {
        Row: {
          created_at: string
          customer_username: string | null
          id: number
          level: string
          maropost_order_id: string | null
          message: string
          page: number | null
          sync_run_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_username?: string | null
          id?: never
          level: string
          maropost_order_id?: string | null
          message: string
          page?: number | null
          sync_run_id: string
        }
        Update: {
          created_at?: string
          customer_username?: string | null
          id?: never
          level?: string
          maropost_order_id?: string | null
          message?: string
          page?: number | null
          sync_run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_history_sync_logs_sync_run_id_fkey"
            columns: ["sync_run_id"]
            isOneToOne: false
            referencedRelation: "order_history_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      order_history_sync_runs: {
        Row: {
          date_from: string
          date_to: string
          error_message: string | null
          finished_at: string | null
          id: string
          lines_upserted: number
          order_statuses: string[]
          orders_failed: number
          orders_fetched: number
          orders_imported: number
          orders_skipped: number
          orders_updated: number
          pages_fetched: number
          started_at: string
          started_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          date_from: string
          date_to: string
          error_message?: string | null
          finished_at?: string | null
          id?: string
          lines_upserted?: number
          order_statuses?: string[]
          orders_failed?: number
          orders_fetched?: number
          orders_imported?: number
          orders_skipped?: number
          orders_updated?: number
          pages_fetched?: number
          started_at?: string
          started_by?: string | null
          status?: string
        }
        Update: {
          date_from?: string
          date_to?: string
          error_message?: string | null
          finished_at?: string | null
          id?: string
          lines_upserted?: number
          order_statuses?: string[]
          orders_failed?: number
          orders_fetched?: number
          orders_imported?: number
          orders_skipped?: number
          orders_updated?: number
          pages_fetched?: number
          started_at?: string
          started_by?: string | null
          status?: string
        }
        Relationships: []
      }
      order_lines: {
        Row: {
          bko: number
          buy_price: number
          coupon_discount: number
          created_at: string
          discount_amount: number
          discount_percent: number
          discount_type: string
          id: number
          ignore_backorder: boolean
          image_url: string | null
          line_note: string | null
          line_total: number
          name: string
          order_id: number
          qty: number
          sku: string
          sort_order: number
          status: string
          tax_free: boolean
          unit_price: number
          updated_at: string
          warehouse: string
        }
        ComputedFields: never
        Insert: {
          bko?: number
          buy_price?: number
          coupon_discount?: number
          created_at?: string
          discount_amount?: number
          discount_percent?: number
          discount_type?: string
          id?: never
          ignore_backorder?: boolean
          image_url?: string | null
          line_note?: string | null
          line_total?: number
          name: string
          order_id: number
          qty?: number
          sku: string
          sort_order?: number
          status?: string
          tax_free?: boolean
          unit_price?: number
          updated_at?: string
          warehouse?: string
        }
        Update: {
          bko?: number
          buy_price?: number
          coupon_discount?: number
          created_at?: string
          discount_amount?: number
          discount_percent?: number
          discount_type?: string
          id?: never
          ignore_backorder?: boolean
          image_url?: string | null
          line_note?: string | null
          line_total?: number
          name?: string
          order_id?: number
          qty?: number
          sku?: string
          sort_order?: number
          status?: string
          tax_free?: boolean
          unit_price?: number
          updated_at?: string
          warehouse?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_lines_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_quote_approvals: {
        Row: {
          approval_note: string | null
          approved_at: string | null
          approved_by_name: string | null
          approved_ip: string | null
          approved_po_number: string | null
          approved_user_agent: string | null
          attached_brochures: NonNullable<Json>
          created_at: string
          expires_at: string
          id: number
          included_backorders: boolean
          order_id: number
          quote_log_id: number | null
          quote_snapshot_hash: string
          responded_at: string | null
          responded_by_name: string | null
          responded_ip: string | null
          responded_user_agent: string | null
          response_action: string | null
          response_note: string | null
          revoked_at: string | null
          sent_by: string | null
          sent_by_email: string
          sent_by_name: string | null
          sent_from_email: string
          sent_to_emails: string[]
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          approval_note?: string | null
          approved_at?: string | null
          approved_by_name?: string | null
          approved_ip?: string | null
          approved_po_number?: string | null
          approved_user_agent?: string | null
          attached_brochures?: NonNullable<Json>
          created_at?: string
          expires_at: string
          id?: never
          included_backorders?: boolean
          order_id: number
          quote_log_id?: number | null
          quote_snapshot_hash: string
          responded_at?: string | null
          responded_by_name?: string | null
          responded_ip?: string | null
          responded_user_agent?: string | null
          response_action?: string | null
          response_note?: string | null
          revoked_at?: string | null
          sent_by?: string | null
          sent_by_email?: string
          sent_by_name?: string | null
          sent_from_email: string
          sent_to_emails?: string[]
          token_hash: string
        }
        Update: {
          approval_note?: string | null
          approved_at?: string | null
          approved_by_name?: string | null
          approved_ip?: string | null
          approved_po_number?: string | null
          approved_user_agent?: string | null
          attached_brochures?: NonNullable<Json>
          created_at?: string
          expires_at?: string
          id?: never
          included_backorders?: boolean
          order_id?: number
          quote_log_id?: number | null
          quote_snapshot_hash?: string
          responded_at?: string | null
          responded_by_name?: string | null
          responded_ip?: string | null
          responded_user_agent?: string | null
          response_action?: string | null
          response_note?: string | null
          revoked_at?: string | null
          sent_by?: string | null
          sent_by_email?: string
          sent_by_name?: string | null
          sent_from_email?: string
          sent_to_emails?: string[]
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_quote_approvals_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_quote_approvals_quote_log_id_fkey"
            columns: ["quote_log_id"]
            isOneToOne: false
            referencedRelation: "order_quote_logs"
            referencedColumns: ["id"]
          },
        ]
      }
      order_quote_logs: {
        Row: {
          cc_recipients: string[]
          created_at: string
          from_email: string
          id: number
          included_backorders: boolean
          order_id: number
          sent_at: string
          sent_by: string | null
          sent_by_email: string
          sent_by_name: string | null
          subject: string
          to_recipients: string[]
        }
        ComputedFields: never
        Insert: {
          cc_recipients?: string[]
          created_at?: string
          from_email: string
          id?: never
          included_backorders?: boolean
          order_id: number
          sent_at?: string
          sent_by?: string | null
          sent_by_email?: string
          sent_by_name?: string | null
          subject?: string
          to_recipients?: string[]
        }
        Update: {
          cc_recipients?: string[]
          created_at?: string
          from_email?: string
          id?: never
          included_backorders?: boolean
          order_id?: number
          sent_at?: string
          sent_by?: string | null
          sent_by_email?: string
          sent_by_name?: string | null
          subject?: string
          to_recipients?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "order_quote_logs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          amount_owed: number
          amount_paid: number
          billing_company: string | null
          billing_country: string
          billing_email: string | null
          billing_fax: string | null
          billing_first_name: string | null
          billing_last_name: string | null
          billing_phone: string | null
          billing_postal_code: string | null
          billing_state: string | null
          billing_street_address: string | null
          billing_street_address_2: string | null
          billing_suburb_city: string | null
          created_at: string
          created_by: string | null
          customer_id: number | null
          customer_instructions: string | null
          date_required: string | null
          discount_subtotal: number
          doc_template: string
          emails_last_synced_at: string | null
          grand_total: number
          id: number
          internal_notes: string | null
          maropost_order_id: string | null
          maropost_payload: Json | null
          maropost_response: Json | null
          maropost_sync_error: string | null
          maropost_synced_at: string | null
          order_number: string
          order_type: string
          parent_order_id: number | null
          product_subtotal: number
          purchase_order_number: string | null
          quote_sent_at: string | null
          quote_sent_by: string | null
          quote_sent_to: string | null
          requestor_email: string | null
          requestor_name: string | null
          sales_channel: string
          shipping_address_id: number | null
          shipping_company: string | null
          shipping_cost: number
          shipping_country: string
          shipping_discount_amount: number
          shipping_discount_percent: number
          shipping_fax: string | null
          shipping_first_name: string | null
          shipping_last_name: string | null
          shipping_option: string
          shipping_phone: string | null
          shipping_postal_code: string | null
          shipping_state: string | null
          shipping_street_address: string | null
          shipping_street_address_2: string | null
          shipping_subtotal: number
          shipping_suburb_city: string | null
          shipping_weight: number
          signature_required: boolean
          status: string
          surcharge_amount: number
          surcharge_percent: number
          tax_amount: number
          tax_free_shipping: boolean
          tax_inclusive: boolean
          tax_rate: number
          tax_reference: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_owed?: number
          amount_paid?: number
          billing_company?: string | null
          billing_country?: string
          billing_email?: string | null
          billing_fax?: string | null
          billing_first_name?: string | null
          billing_last_name?: string | null
          billing_phone?: string | null
          billing_postal_code?: string | null
          billing_state?: string | null
          billing_street_address?: string | null
          billing_street_address_2?: string | null
          billing_suburb_city?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: number | null
          customer_instructions?: string | null
          date_required?: string | null
          discount_subtotal?: number
          doc_template?: string
          emails_last_synced_at?: string | null
          grand_total?: number
          id?: never
          internal_notes?: string | null
          maropost_order_id?: string | null
          maropost_payload?: Json | null
          maropost_response?: Json | null
          maropost_sync_error?: string | null
          maropost_synced_at?: string | null
          order_number: string
          order_type?: string
          parent_order_id?: number | null
          product_subtotal?: number
          purchase_order_number?: string | null
          quote_sent_at?: string | null
          quote_sent_by?: string | null
          quote_sent_to?: string | null
          requestor_email?: string | null
          requestor_name?: string | null
          sales_channel?: string
          shipping_address_id?: number | null
          shipping_company?: string | null
          shipping_cost?: number
          shipping_country?: string
          shipping_discount_amount?: number
          shipping_discount_percent?: number
          shipping_fax?: string | null
          shipping_first_name?: string | null
          shipping_last_name?: string | null
          shipping_option?: string
          shipping_phone?: string | null
          shipping_postal_code?: string | null
          shipping_state?: string | null
          shipping_street_address?: string | null
          shipping_street_address_2?: string | null
          shipping_subtotal?: number
          shipping_suburb_city?: string | null
          shipping_weight?: number
          signature_required?: boolean
          status?: string
          surcharge_amount?: number
          surcharge_percent?: number
          tax_amount?: number
          tax_free_shipping?: boolean
          tax_inclusive?: boolean
          tax_rate?: number
          tax_reference?: string | null
          updated_at?: string
        }
        Update: {
          amount_owed?: number
          amount_paid?: number
          billing_company?: string | null
          billing_country?: string
          billing_email?: string | null
          billing_fax?: string | null
          billing_first_name?: string | null
          billing_last_name?: string | null
          billing_phone?: string | null
          billing_postal_code?: string | null
          billing_state?: string | null
          billing_street_address?: string | null
          billing_street_address_2?: string | null
          billing_suburb_city?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: number | null
          customer_instructions?: string | null
          date_required?: string | null
          discount_subtotal?: number
          doc_template?: string
          emails_last_synced_at?: string | null
          grand_total?: number
          id?: never
          internal_notes?: string | null
          maropost_order_id?: string | null
          maropost_payload?: Json | null
          maropost_response?: Json | null
          maropost_sync_error?: string | null
          maropost_synced_at?: string | null
          order_number?: string
          order_type?: string
          parent_order_id?: number | null
          product_subtotal?: number
          purchase_order_number?: string | null
          quote_sent_at?: string | null
          quote_sent_by?: string | null
          quote_sent_to?: string | null
          requestor_email?: string | null
          requestor_name?: string | null
          sales_channel?: string
          shipping_address_id?: number | null
          shipping_company?: string | null
          shipping_cost?: number
          shipping_country?: string
          shipping_discount_amount?: number
          shipping_discount_percent?: number
          shipping_fax?: string | null
          shipping_first_name?: string | null
          shipping_last_name?: string | null
          shipping_option?: string
          shipping_phone?: string | null
          shipping_postal_code?: string | null
          shipping_state?: string | null
          shipping_street_address?: string | null
          shipping_street_address_2?: string | null
          shipping_subtotal?: number
          shipping_suburb_city?: string | null
          shipping_weight?: number
          signature_required?: boolean
          status?: string
          surcharge_amount?: number
          surcharge_percent?: number
          tax_amount?: number
          tax_free_shipping?: boolean
          tax_inclusive?: boolean
          tax_rate?: number
          tax_reference?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_parent_order_id_fkey"
            columns: ["parent_order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_shipping_address_id_fkey"
            columns: ["shipping_address_id"]
            isOneToOne: false
            referencedRelation: "customer_shipping_addresses"
            referencedColumns: ["id"]
          },
        ]
      }
      product_sync_runs: {
        Row: {
          error_message: string | null
          finished_at: string | null
          id: string
          pages_fetched: number
          products_deactivated: number
          products_fetched: number
          products_upserted: number
          started_at: string
          started_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          error_message?: string | null
          finished_at?: string | null
          id?: string
          pages_fetched?: number
          products_deactivated?: number
          products_fetched?: number
          products_upserted?: number
          started_at?: string
          started_by?: string | null
          status?: string
        }
        Update: {
          error_message?: string | null
          finished_at?: string | null
          id?: string
          pages_fetched?: number
          products_deactivated?: number
          products_fetched?: number
          products_upserted?: number
          started_at?: string
          started_by?: string | null
          status?: string
        }
        Relationships: []
      }
      products: {
        Row: {
          created_at: string
          default_price: number
          default_purchase_price: number
          id: number
          image_url: string | null
          is_active: boolean
          last_sync_id: string | null
          maropost_inventory_id: string | null
          model: string
          search_keywords: string | null
          search_tsv: unknown
          sku: string
          synced_at: string
          tax_free: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_price?: number
          default_purchase_price?: number
          id?: never
          image_url?: string | null
          is_active?: boolean
          last_sync_id?: string | null
          maropost_inventory_id?: string | null
          model?: string
          search_keywords?: string | null
          search_tsv?: never
          sku: string
          synced_at?: string
          tax_free?: boolean
          updated_at?: string
        }
        Update: {
          created_at?: string
          default_price?: number
          default_purchase_price?: number
          id?: never
          image_url?: string | null
          is_active?: boolean
          last_sync_id?: string | null
          maropost_inventory_id?: string | null
          model?: string
          search_keywords?: string | null
          search_tsv?: never
          sku?: string
          synced_at?: string
          tax_free?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_last_sync_id_fkey"
            columns: ["last_sync_id"]
            isOneToOne: false
            referencedRelation: "product_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          contact_number: string | null
          created_at: string
          email: string
          full_name: string | null
          id: string
          position: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          contact_number?: string | null
          created_at?: string
          email: string
          full_name?: string | null
          id: string
          position?: string | null
          updated_at?: string
        }
        Update: {
          contact_number?: string | null
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          position?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      shipping_option_tiers: {
        Row: {
          created_at: string
          id: number
          max_subtotal: number | null
          min_subtotal: number
          shipping_cost: number
          shipping_option_id: number
          sort_order: number
          tax_inclusive: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          max_subtotal?: number | null
          min_subtotal?: number
          shipping_cost?: number
          shipping_option_id: number
          sort_order?: number
          tax_inclusive?: boolean
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: never
          max_subtotal?: number | null
          min_subtotal?: number
          shipping_cost?: number
          shipping_option_id?: number
          sort_order?: number
          tax_inclusive?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shipping_option_tiers_shipping_option_id_fkey"
            columns: ["shipping_option_id"]
            isOneToOne: false
            referencedRelation: "shipping_options"
            referencedColumns: ["id"]
          },
        ]
      }
      shipping_options: {
        Row: {
          created_at: string
          created_by: string | null
          default_cost: number
          description: string | null
          id: number
          is_active: boolean
          is_default: boolean
          name: string
          pricing_mode: string
          sort_order: number
          tax_free: boolean
          tax_inclusive: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          default_cost?: number
          description?: string | null
          id?: never
          is_active?: boolean
          is_default?: boolean
          name: string
          pricing_mode?: string
          sort_order?: number
          tax_free?: boolean
          tax_inclusive?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          default_cost?: number
          description?: string | null
          id?: never
          is_active?: boolean
          is_default?: boolean
          name?: string
          pricing_mode?: string
          sort_order?: number
          tax_free?: boolean
          tax_inclusive?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      user_notifications: {
        Row: {
          actor_email: string | null
          actor_name: string | null
          actor_type: string
          actor_user_id: string | null
          category: string
          created_at: string
          description: string | null
          event_type: string
          history_log_id: number | null
          id: number
          metadata: NonNullable<Json>
          occurred_at: string
          order_email_id: number | null
          order_id: number
          order_number: string
          read_at: string | null
          recipient_user_id: string
          severity: string
          title: string
        }
        ComputedFields: never
        Insert: {
          actor_email?: string | null
          actor_name?: string | null
          actor_type?: string
          actor_user_id?: string | null
          category: string
          created_at?: string
          description?: string | null
          event_type: string
          history_log_id?: number | null
          id?: never
          metadata?: NonNullable<Json>
          occurred_at?: string
          order_email_id?: number | null
          order_id: number
          order_number: string
          read_at?: string | null
          recipient_user_id: string
          severity?: string
          title: string
        }
        Update: {
          actor_email?: string | null
          actor_name?: string | null
          actor_type?: string
          actor_user_id?: string | null
          category?: string
          created_at?: string
          description?: string | null
          event_type?: string
          history_log_id?: number | null
          id?: never
          metadata?: NonNullable<Json>
          occurred_at?: string
          order_email_id?: number | null
          order_id?: number
          order_number?: string
          read_at?: string | null
          recipient_user_id?: string
          severity?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_notifications_history_log_id_fkey"
            columns: ["history_log_id"]
            isOneToOne: false
            referencedRelation: "order_history_logs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_notifications_order_email_id_fkey"
            columns: ["order_email_id"]
            isOneToOne: false
            referencedRelation: "order_emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_notifications_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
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
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      get_order_history_sync_stats: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_order_product_suggestions: {
        Args: {
          p_customer_id?: number
          p_customer_username?: string
          p_limit?: number
          p_mode?: string
        }
        Returns: {
          default_price: number
          default_purchase_price: number
          id: number
          image_url: string
          last_ordered_at: string
          last_qty: number
          last_unit_price: number
          model: string
          order_count: number
          sku: string
          tax_free: boolean
          total_qty: number
        }[]
      }
      get_shipping_option_order_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          order_count: number
          shipping_option: string
        }[]
      }
      list_account_managers: {
        Args: Record<PropertyKey, never>
        Returns: {
          email: string
          full_name: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
        }[]
      }
      next_order_number: { Args: { p_order_type?: string }; Returns: string }
      search_active_products: {
        Args: {
          p_fuzzy_query?: string
          p_limit?: number
          p_raw_query?: string
          p_token_groups?: Json
          p_tsquery?: string | null
        }
        Returns: {
          default_price: number
          default_purchase_price: number
          id: number
          image_url: string | null
          match_rank: number
          match_score: number
          model: string
          search_keywords: string | null
          sku: string
          tax_free: boolean
        }[]
      }
      set_customer_password_hash: {
        Args: { p_customer_id: number; p_password_hash: string }
        Returns: undefined
      }
      set_default_shipping_option: {
        Args: { p_option_id: number }
        Returns: undefined
      }
      sync_maropost_customers_batch: {
        Args: { p_records: Json; p_sync_id: string; p_user_id: string }
        Returns: Json
      }
      sync_maropost_order_history_batch: {
        Args: { p_records: Json; p_sync_id: string }
        Returns: Json
      }
    }
    Enums: {
      app_role: "superadmin" | "sales" | "customer"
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
      app_role: ["superadmin", "sales", "customer"],
    },
  },
} as const
