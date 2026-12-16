
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "audit_log": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"detail": NonNullable<Json>,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"detail"?: NonNullable<Json>,"id"?: string
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"detail"?: NonNullable<Json>,"id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"cart_items": {
                  Row: {
                    "added_at": string,"bill_to_organisation_id": string | null,"enrolment_ids": (string)[],"hold_action": string | null,"id": string,"line_type": Database["public"]['Enums']["cart_line_type"],"months": number | null,"organisation_id": string | null,"product_id": string,"quantity": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"bill_to_organisation_id"?: string | null,"enrolment_ids"?: (string)[],"hold_action"?: string | null,"id"?: string,"line_type": Database["public"]['Enums']["cart_line_type"],"months"?: number | null,"organisation_id"?: string | null,"product_id": string,"quantity"?: number,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "added_at"?: string,"bill_to_organisation_id"?: string | null,"enrolment_ids"?: (string)[],"hold_action"?: string | null,"id"?: string,"line_type"?: Database["public"]['Enums']["cart_line_type"],"months"?: number | null,"organisation_id"?: string | null,"product_id"?: string,"quantity"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "cart_items_bill_to_organisation_id_fkey"
      columns: ["bill_to_organisation_id"]
isOneToOne: false
      referencedRelation: "organisations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cart_items_organisation_id_fkey"
      columns: ["organisation_id"]
isOneToOne: false
      referencedRelation: "organisations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cart_items_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cart_items_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"checkout_invoices": {
                  Row: {
                    "amount_cents": number,"bill_to_organisation_id": string | null,"checkout_id": string,"created_at": string,"id": string,"invoice_error": string | null,"invoice_failures": number,"invoice_retry_at": string | null,"invoice_status": Database["public"]['Enums']["job_status"],"xero_invoice_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"bill_to_organisation_id"?: string | null,"checkout_id": string,"created_at"?: string,"id"?: string,"invoice_error"?: string | null,"invoice_failures"?: number,"invoice_retry_at"?: string | null,"invoice_status"?: Database["public"]['Enums']["job_status"],"xero_invoice_id"?: string | null
                  }
                  Update: {
                    "amount_cents"?: number,"bill_to_organisation_id"?: string | null,"checkout_id"?: string,"created_at"?: string,"id"?: string,"invoice_error"?: string | null,"invoice_failures"?: number,"invoice_retry_at"?: string | null,"invoice_status"?: Database["public"]['Enums']["job_status"],"xero_invoice_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "checkout_invoices_bill_to_organisation_id_fkey"
      columns: ["bill_to_organisation_id"]
isOneToOne: false
      referencedRelation: "organisations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "checkout_invoices_checkout_id_fkey"
      columns: ["checkout_id"]
isOneToOne: false
      referencedRelation: "checkouts"
      referencedColumns: ["id"]
    }
                  ]
                },"checkouts": {
                  Row: {
                    "amount_cents": number,"cart_item_ids": (string)[],"cart_released_at": string | null,"created_at": string,"id": string,"licence_accepted_at": string | null,"licence_version": string | null,"payer_user_id": string,"pf_payment_id": string | null,"receipt_check_at": string | null,"receipt_sent_at": string | null,"status": Database["public"]['Enums']["order_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"cart_item_ids"?: (string)[],"cart_released_at"?: string | null,"created_at"?: string,"id"?: string,"licence_accepted_at"?: string | null,"licence_version"?: string | null,"payer_user_id": string,"pf_payment_id"?: string | null,"receipt_check_at"?: string | null,"receipt_sent_at"?: string | null,"status"?: Database["public"]['Enums']["order_status"]
                  }
                  Update: {
                    "amount_cents"?: number,"cart_item_ids"?: (string)[],"cart_released_at"?: string | null,"created_at"?: string,"id"?: string,"licence_accepted_at"?: string | null,"licence_version"?: string | null,"payer_user_id"?: string,"pf_payment_id"?: string | null,"receipt_check_at"?: string | null,"receipt_sent_at"?: string | null,"status"?: Database["public"]['Enums']["order_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "checkouts_payer_user_id_fkey"
      columns: ["payer_user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"course_feedback": {
                  Row: {
                    "academy_comment_ciphertext": string | null,"academy_rating": number | null,"course_comment_ciphertext": string | null,"course_id": string,"course_rating": number | null,"created_at": string,"enrolment_id": string | null,"id": string,"skipped": boolean,"testimonial_ciphertext": string | null,"testimonial_consent": boolean,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "academy_comment_ciphertext"?: string | null,"academy_rating"?: number | null,"course_comment_ciphertext"?: string | null,"course_id": string,"course_rating"?: number | null,"created_at"?: string,"enrolment_id"?: string | null,"id"?: string,"skipped"?: boolean,"testimonial_ciphertext"?: string | null,"testimonial_consent"?: boolean,"user_id"?: string | null
                  }
                  Update: {
                    "academy_comment_ciphertext"?: string | null,"academy_rating"?: number | null,"course_comment_ciphertext"?: string | null,"course_id"?: string,"course_rating"?: number | null,"created_at"?: string,"enrolment_id"?: string | null,"id"?: string,"skipped"?: boolean,"testimonial_ciphertext"?: string | null,"testimonial_consent"?: boolean,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "course_feedback_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "course_feedback_enrolment_id_fkey"
      columns: ["enrolment_id"]
isOneToOne: true
      referencedRelation: "enrolments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "course_feedback_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"courses": {
                  Row: {
                    "access_months": number,"additional_months": number,"cpd_points": number,"extension_price_cents": number,"id": string,"individual_price_cents": number,"landing": NonNullable<Json>,"published": boolean,"refund_admin_fee_cents": number,"refund_percent": number,"seat_price_cents": number,"slug": string,"summary": string,"talentlms_course_id": string,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_months": number,"additional_months"?: number,"cpd_points"?: number,"extension_price_cents": number,"id"?: string,"individual_price_cents": number,"landing"?: NonNullable<Json>,"published"?: boolean,"refund_admin_fee_cents"?: number,"refund_percent"?: number,"seat_price_cents": number,"slug": string,"summary"?: string,"talentlms_course_id"?: string,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "access_months"?: number,"additional_months"?: number,"cpd_points"?: number,"extension_price_cents"?: number,"id"?: string,"individual_price_cents"?: number,"landing"?: NonNullable<Json>,"published"?: boolean,"refund_admin_fee_cents"?: number,"refund_percent"?: number,"seat_price_cents"?: number,"slug"?: string,"summary"?: string,"talentlms_course_id"?: string,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"crud_run_items": {
                  Row: {
                    "action": string,"attempt": number,"course_id": string | null,"created_at": string,"entity": string,"entity_id": string | null,"id": string,"message": string,"run_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"attempt": number,"course_id"?: string | null,"created_at"?: string,"entity": string,"entity_id"?: string | null,"id"?: string,"message": string,"run_id": string
                  }
                  Update: {
                    "action"?: string,"attempt"?: number,"course_id"?: string | null,"created_at"?: string,"entity"?: string,"entity_id"?: string | null,"id"?: string,"message"?: string,"run_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "crud_run_items_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "crud_run_items_run_id_fkey"
      columns: ["run_id"]
isOneToOne: false
      referencedRelation: "crud_runs"
      referencedColumns: ["id"]
    }
                  ]
                },"crud_runs": {
                  Row: {
                    "alert_error": string | null,"alerted_at": string | null,"attempts": number,"checked": number,"course_results": NonNullable<Json>,"created": number,"deleted": number,"error": string | null,"failed_items": number,"finished_at": string | null,"flagged": number,"id": string,"job": string,"run_date": string,"started_at": string,"status": string,"trigger": string,"updated": number
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_error"?: string | null,"alerted_at"?: string | null,"attempts"?: number,"checked"?: number,"course_results"?: NonNullable<Json>,"created"?: number,"deleted"?: number,"error"?: string | null,"failed_items"?: number,"finished_at"?: string | null,"flagged"?: number,"id"?: string,"job": string,"run_date": string,"started_at"?: string,"status": string,"trigger": string,"updated"?: number
                  }
                  Update: {
                    "alert_error"?: string | null,"alerted_at"?: string | null,"attempts"?: number,"checked"?: number,"course_results"?: NonNullable<Json>,"created"?: number,"deleted"?: number,"error"?: string | null,"failed_items"?: number,"finished_at"?: string | null,"flagged"?: number,"id"?: string,"job"?: string,"run_date"?: string,"started_at"?: string,"status"?: string,"trigger"?: string,"updated"?: number
                  }
                  Relationships: [
                    
                  ]
                },"download_events": {
                  Row: {
                    "at": string,"entitlement_id": string,"id": number,"ip_hash": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "at"?: string,"entitlement_id": string,"id"?: never,"ip_hash"?: string | null
                  }
                  Update: {
                    "at"?: string,"entitlement_id"?: string,"id"?: never,"ip_hash"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "download_events_entitlement_id_fkey"
      columns: ["entitlement_id"]
isOneToOne: false
      referencedRelation: "entitlements"
      referencedColumns: ["id"]
    }
                  ]
                },"enrolment_extensions": {
                  Row: {
                    "actor_id": string | null,"created_at": string,"enrolment_id": string,"id": string,"months": number,"order_id": string | null,"source": Database["public"]['Enums']["extension_source"]
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"created_at"?: string,"enrolment_id": string,"id"?: string,"months": number,"order_id"?: string | null,"source": Database["public"]['Enums']["extension_source"]
                  }
                  Update: {
                    "actor_id"?: string | null,"created_at"?: string,"enrolment_id"?: string,"id"?: string,"months"?: number,"order_id"?: string | null,"source"?: Database["public"]['Enums']["extension_source"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "enrolment_extensions_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "enrolment_extensions_enrolment_id_fkey"
      columns: ["enrolment_id"]
isOneToOne: false
      referencedRelation: "enrolments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "enrolment_extensions_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    }
                  ]
                },"enrolments": {
                  Row: {
                    "access_ends_at": string,"access_starts_at": string,"completed_at": string | null,"completion_notified_at": string | null,"course_id": string,"first_opened_at": string | null,"id": string,"lms_access": Database["public"]['Enums']["lms_access"],"lms_enrolled_at": string | null,"lms_status": string | null,"lms_time_spent_seconds": number | null,"order_id": string | null,"organisation_id": string | null,"progress_percent": number,"progress_synced_at": string | null,"revoke_reason": Database["public"]['Enums']["revoke_reason"] | null,"source": string,"talentlms_user_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_ends_at": string,"access_starts_at": string,"completed_at"?: string | null,"completion_notified_at"?: string | null,"course_id": string,"first_opened_at"?: string | null,"id"?: string,"lms_access"?: Database["public"]['Enums']["lms_access"],"lms_enrolled_at"?: string | null,"lms_status"?: string | null,"lms_time_spent_seconds"?: number | null,"order_id"?: string | null,"organisation_id"?: string | null,"progress_percent"?: number,"progress_synced_at"?: string | null,"revoke_reason"?: Database["public"]['Enums']["revoke_reason"] | null,"source": string,"talentlms_user_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "access_ends_at"?: string,"access_starts_at"?: string,"completed_at"?: string | null,"completion_notified_at"?: string | null,"course_id"?: string,"first_opened_at"?: string | null,"id"?: string,"lms_access"?: Database["public"]['Enums']["lms_access"],"lms_enrolled_at"?: string | null,"lms_status"?: string | null,"lms_time_spent_seconds"?: number | null,"order_id"?: string | null,"organisation_id"?: string | null,"progress_percent"?: number,"progress_synced_at"?: string | null,"revoke_reason"?: Database["public"]['Enums']["revoke_reason"] | null,"source"?: string,"talentlms_user_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "enrolments_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "enrolments_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "enrolments_organisation_id_fkey"
      columns: ["organisation_id"]
isOneToOne: false
      referencedRelation: "organisations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "enrolments_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"entitlements": {
                  Row: {
                    "download_count": number,"first_downloaded_at": string | null,"granted_at": string,"id": string,"licensed_at": string | null,"licensed_path": string | null,"limit_notified_at": string | null,"order_id": string,"product_id": string,"revoke_reason": string | null,"revoked_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "download_count"?: number,"first_downloaded_at"?: string | null,"granted_at"?: string,"id"?: string,"licensed_at"?: string | null,"licensed_path"?: string | null,"limit_notified_at"?: string | null,"order_id": string,"product_id": string,"revoke_reason"?: string | null,"revoked_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "download_count"?: number,"first_downloaded_at"?: string | null,"granted_at"?: string,"id"?: string,"licensed_at"?: string | null,"licensed_path"?: string | null,"limit_notified_at"?: string | null,"order_id"?: string,"product_id"?: string,"revoke_reason"?: string | null,"revoked_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "entitlements_order_id_fkey"
      columns: ["order_id"]
isOneToOne: true
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "entitlements_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "entitlements_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"lms_drift": {
                  Row: {
                    "course_id": string,"first_seen_at": string,"id": string,"last_seen_at": string,"name_ciphertext": string | null,"resolved_at": string | null,"talentlms_user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id": string,"first_seen_at"?: string,"id"?: string,"last_seen_at"?: string,"name_ciphertext"?: string | null,"resolved_at"?: string | null,"talentlms_user_id": string
                  }
                  Update: {
                    "course_id"?: string,"first_seen_at"?: string,"id"?: string,"last_seen_at"?: string,"name_ciphertext"?: string | null,"resolved_at"?: string | null,"talentlms_user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lms_drift_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    }
                  ]
                },"order_refunds": {
                  Row: {
                    "amount_cents": number,"created_at": string,"credit_error": string | null,"credit_status": Database["public"]['Enums']["job_status"],"ended_access": boolean,"id": string,"method": string,"note": string | null,"order_id": string,"recorded_by": string,"reference": string | null,"refunded_at": string,"xero_credit_note_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"created_at"?: string,"credit_error"?: string | null,"credit_status"?: Database["public"]['Enums']["job_status"],"ended_access"?: boolean,"id"?: string,"method": string,"note"?: string | null,"order_id": string,"recorded_by": string,"reference"?: string | null,"refunded_at": string,"xero_credit_note_id"?: string | null
                  }
                  Update: {
                    "amount_cents"?: number,"created_at"?: string,"credit_error"?: string | null,"credit_status"?: Database["public"]['Enums']["job_status"],"ended_access"?: boolean,"id"?: string,"method"?: string,"note"?: string | null,"order_id"?: string,"recorded_by"?: string,"reference"?: string | null,"refunded_at"?: string,"xero_credit_note_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "order_refunds_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_refunds_recorded_by_fkey"
      columns: ["recorded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"orders": {
                  Row: {
                    "access_months": number | null,"amount_cents": number,"bill_to_organisation_id": string | null,"checkout_id": string,"course_id": string | null,"created_at": string,"duplicate_of_enrolment": string | null,"id": string,"metadata": NonNullable<Json>,"note": string | null,"organisation_id": string | null,"paid_at": string | null,"payer_user_id": string,"payment_method": string,"payment_reference": string | null,"pf_payment_id": string | null,"product_id": string | null,"provision_error": string | null,"provision_failures": number,"provision_retry_at": string | null,"provision_status": Database["public"]['Enums']["job_status"],"quantity": number,"recorded_by": string | null,"refund_percent": number,"status": Database["public"]['Enums']["order_status"],"type": Database["public"]['Enums']["order_type"],"unit_amount_cents": number
                  }
                  ComputedFields: never
                  Insert: {
                    "access_months"?: number | null,"amount_cents": number,"bill_to_organisation_id"?: string | null,"checkout_id": string,"course_id"?: string | null,"created_at"?: string,"duplicate_of_enrolment"?: string | null,"id"?: string,"metadata"?: NonNullable<Json>,"note"?: string | null,"organisation_id"?: string | null,"paid_at"?: string | null,"payer_user_id": string,"payment_method"?: string,"payment_reference"?: string | null,"pf_payment_id"?: string | null,"product_id"?: string | null,"provision_error"?: string | null,"provision_failures"?: number,"provision_retry_at"?: string | null,"provision_status"?: Database["public"]['Enums']["job_status"],"quantity": number,"recorded_by"?: string | null,"refund_percent": number,"status"?: Database["public"]['Enums']["order_status"],"type": Database["public"]['Enums']["order_type"],"unit_amount_cents": number
                  }
                  Update: {
                    "access_months"?: number | null,"amount_cents"?: number,"bill_to_organisation_id"?: string | null,"checkout_id"?: string,"course_id"?: string | null,"created_at"?: string,"duplicate_of_enrolment"?: string | null,"id"?: string,"metadata"?: NonNullable<Json>,"note"?: string | null,"organisation_id"?: string | null,"paid_at"?: string | null,"payer_user_id"?: string,"payment_method"?: string,"payment_reference"?: string | null,"pf_payment_id"?: string | null,"product_id"?: string | null,"provision_error"?: string | null,"provision_failures"?: number,"provision_retry_at"?: string | null,"provision_status"?: Database["public"]['Enums']["job_status"],"quantity"?: number,"recorded_by"?: string | null,"refund_percent"?: number,"status"?: Database["public"]['Enums']["order_status"],"type"?: Database["public"]['Enums']["order_type"],"unit_amount_cents"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "orders_bill_to_organisation_id_fkey"
      columns: ["bill_to_organisation_id"]
isOneToOne: false
      referencedRelation: "organisations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_checkout_id_fkey"
      columns: ["checkout_id"]
isOneToOne: false
      referencedRelation: "checkouts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_duplicate_of_enrolment_fkey"
      columns: ["duplicate_of_enrolment"]
isOneToOne: false
      referencedRelation: "enrolments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_organisation_id_fkey"
      columns: ["organisation_id"]
isOneToOne: false
      referencedRelation: "organisations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_payer_user_id_fkey"
      columns: ["payer_user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_recorded_by_fkey"
      columns: ["recorded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"organisation_members": {
                  Row: {
                    "organisation_id": string,"permissions": (string)[],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "organisation_id": string,"permissions"?: (string)[],"user_id": string
                  }
                  Update: {
                    "organisation_id"?: string,"permissions"?: (string)[],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "organisation_members_organisation_id_fkey"
      columns: ["organisation_id"]
isOneToOne: false
      referencedRelation: "organisations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "organisation_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"organisations": {
                  Row: {
                    "billing_email_ciphertext": string | null,"billing_email_hash": string | null,"created_at": string,"id": string,"name": string,"vat_number": string | null,"vat_registered": boolean,"xero_contact_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "billing_email_ciphertext"?: string | null,"billing_email_hash"?: string | null,"created_at"?: string,"id"?: string,"name": string,"vat_number"?: string | null,"vat_registered"?: boolean,"xero_contact_id"?: string | null
                  }
                  Update: {
                    "billing_email_ciphertext"?: string | null,"billing_email_hash"?: string | null,"created_at"?: string,"id"?: string,"name"?: string,"vat_number"?: string | null,"vat_registered"?: boolean,"xero_contact_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"platform_settings": {
                  Row: {
                    "hold_extension_fee_cents": number,"hold_extension_months": number,"hold_reinstatement_fee_cents": number,"id": number,"lapsed_extension_fee_cents": number,"mfa_roles": (Database["public"]['Enums']["user_role"])[],"notification_email_ciphertext": string | null,"queue_locked_until": string | null,"queue_rerun": boolean,"refund_admin_fee_cents": number,"refund_max_progress_percent": number,"refunds_enabled": boolean,"seat_hold_months": number,"site_live": boolean,"xero_bank_account_code": string,"xero_clearing_account_code": string
                  }
                  ComputedFields: never
                  Insert: {
                    "hold_extension_fee_cents"?: number,"hold_extension_months"?: number,"hold_reinstatement_fee_cents"?: number,"id"?: number,"lapsed_extension_fee_cents"?: number,"mfa_roles"?: (Database["public"]['Enums']["user_role"])[],"notification_email_ciphertext"?: string | null,"queue_locked_until"?: string | null,"queue_rerun"?: boolean,"refund_admin_fee_cents"?: number,"refund_max_progress_percent"?: number,"refunds_enabled"?: boolean,"seat_hold_months"?: number,"site_live"?: boolean,"xero_bank_account_code"?: string,"xero_clearing_account_code"?: string
                  }
                  Update: {
                    "hold_extension_fee_cents"?: number,"hold_extension_months"?: number,"hold_reinstatement_fee_cents"?: number,"id"?: number,"lapsed_extension_fee_cents"?: number,"mfa_roles"?: (Database["public"]['Enums']["user_role"])[],"notification_email_ciphertext"?: string | null,"queue_locked_until"?: string | null,"queue_rerun"?: boolean,"refund_admin_fee_cents"?: number,"refund_max_progress_percent"?: number,"refunds_enabled"?: boolean,"seat_hold_months"?: number,"site_live"?: boolean,"xero_bank_account_code"?: string,"xero_clearing_account_code"?: string
                  }
                  Relationships: [
                    
                  ]
                },"product_categories": {
                  Row: {
                    "created_at": string,"id": string,"kind": Database["public"]['Enums']["product_kind"],"name": string,"slug": string,"sort": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"kind": Database["public"]['Enums']["product_kind"],"name": string,"slug": string,"sort"?: number
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["product_kind"],"name"?: string,"slug"?: string,"sort"?: number
                  }
                  Relationships: [
                    
                  ]
                },"products": {
                  Row: {
                    "active": boolean,"category_id": string | null,"course_id": string | null,"cover_path": string | null,"created_at": string,"description": string | null,"file_bytes": number | null,"file_path": string | null,"id": string,"kind": Database["public"]['Enums']["product_kind"],"page_count": number | null,"preview_count": number,"price_cents": number | null,"slug": string | null,"sort": number,"summary": string | null,"title": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"category_id"?: string | null,"course_id"?: string | null,"cover_path"?: string | null,"created_at"?: string,"description"?: string | null,"file_bytes"?: number | null,"file_path"?: string | null,"id"?: string,"kind": Database["public"]['Enums']["product_kind"],"page_count"?: number | null,"preview_count"?: number,"price_cents"?: number | null,"slug"?: string | null,"sort"?: number,"summary"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"category_id"?: string | null,"course_id"?: string | null,"cover_path"?: string | null,"created_at"?: string,"description"?: string | null,"file_bytes"?: number | null,"file_path"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["product_kind"],"page_count"?: number | null,"preview_count"?: number,"price_cents"?: number | null,"slug"?: string | null,"sort"?: number,"summary"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "products_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "product_categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "products_course_id_fkey"
      columns: ["course_id"]
isOneToOne: true
      referencedRelation: "courses"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"email_ciphertext": string,"email_confirmed": boolean,"email_hash": string,"hpcsa_number_ciphertext": string | null,"id": string,"lms_erasure_pending": boolean,"name_ciphertext": string,"nursing_number_ciphertext": string | null,"pending_email_ciphertext": string | null,"pending_email_expires_at": string | null,"pending_email_hash": string | null,"pending_email_token_hash": string | null,"privacy_accepted_at": string | null,"privacy_version": string | null,"referral_answered_at": string | null,"referral_detail_ciphertext": string | null,"referral_label": string | null,"referral_source_id": string | null,"terms_accepted_at": string | null,"terms_version": string | null,"username": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"email_ciphertext": string,"email_confirmed"?: boolean,"email_hash": string,"hpcsa_number_ciphertext"?: string | null,"id": string,"lms_erasure_pending"?: boolean,"name_ciphertext": string,"nursing_number_ciphertext"?: string | null,"pending_email_ciphertext"?: string | null,"pending_email_expires_at"?: string | null,"pending_email_hash"?: string | null,"pending_email_token_hash"?: string | null,"privacy_accepted_at"?: string | null,"privacy_version"?: string | null,"referral_answered_at"?: string | null,"referral_detail_ciphertext"?: string | null,"referral_label"?: string | null,"referral_source_id"?: string | null,"terms_accepted_at"?: string | null,"terms_version"?: string | null,"username": string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"email_ciphertext"?: string,"email_confirmed"?: boolean,"email_hash"?: string,"hpcsa_number_ciphertext"?: string | null,"id"?: string,"lms_erasure_pending"?: boolean,"name_ciphertext"?: string,"nursing_number_ciphertext"?: string | null,"pending_email_ciphertext"?: string | null,"pending_email_expires_at"?: string | null,"pending_email_hash"?: string | null,"pending_email_token_hash"?: string | null,"privacy_accepted_at"?: string | null,"privacy_version"?: string | null,"referral_answered_at"?: string | null,"referral_detail_ciphertext"?: string | null,"referral_label"?: string | null,"referral_source_id"?: string | null,"terms_accepted_at"?: string | null,"terms_version"?: string | null,"username"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_referral_source_id_fkey"
      columns: ["referral_source_id"]
isOneToOne: false
      referencedRelation: "referral_sources"
      referencedColumns: ["id"]
    }
                  ]
                },"rate_limits": {
                  Row: {
                    "hits": number,"key": string,"reset_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "hits": number,"key": string,"reset_at": string
                  }
                  Update: {
                    "hits"?: number,"key"?: string,"reset_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"referral_sources": {
                  Row: {
                    "active": boolean,"asks_detail": boolean,"created_at": string,"id": string,"label": string,"sort_order": number
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"asks_detail"?: boolean,"created_at"?: string,"id"?: string,"label": string,"sort_order"?: number
                  }
                  Update: {
                    "active"?: boolean,"asks_detail"?: boolean,"created_at"?: string,"id"?: string,"label"?: string,"sort_order"?: number
                  }
                  Relationships: [
                    
                  ]
                },"refund_requests": {
                  Row: {
                    "amount_cents": number,"created_at": string,"credit_status": Database["public"]['Enums']["job_status"],"enrolment_id": string,"id": string,"payer_user_id": string,"payfast_check": Json | null,"payfast_refund_ids": NonNullable<Json>,"processing_started_at": string | null,"quote": NonNullable<Json>,"resolved_at": string | null,"status": Database["public"]['Enums']["refund_status"],"xero_credit_note_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"created_at"?: string,"credit_status"?: Database["public"]['Enums']["job_status"],"enrolment_id": string,"id"?: string,"payer_user_id": string,"payfast_check"?: Json | null,"payfast_refund_ids"?: NonNullable<Json>,"processing_started_at"?: string | null,"quote"?: NonNullable<Json>,"resolved_at"?: string | null,"status"?: Database["public"]['Enums']["refund_status"],"xero_credit_note_id"?: string | null
                  }
                  Update: {
                    "amount_cents"?: number,"created_at"?: string,"credit_status"?: Database["public"]['Enums']["job_status"],"enrolment_id"?: string,"id"?: string,"payer_user_id"?: string,"payfast_check"?: Json | null,"payfast_refund_ids"?: NonNullable<Json>,"processing_started_at"?: string | null,"quote"?: NonNullable<Json>,"resolved_at"?: string | null,"status"?: Database["public"]['Enums']["refund_status"],"xero_credit_note_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "refund_requests_enrolment_id_fkey"
      columns: ["enrolment_id"]
isOneToOne: true
      referencedRelation: "enrolments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "refund_requests_payer_user_id_fkey"
      columns: ["payer_user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"seat_assignments": {
                  Row: {
                    "accepted_at": string | null,"course_id": string,"email_ciphertext": string,"email_hash": string,"id": string,"invited_at": string,"name_ciphertext": string,"seat_pool_id": string,"status": Database["public"]['Enums']["seat_status"],"token_hash": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"course_id": string,"email_ciphertext": string,"email_hash": string,"id"?: string,"invited_at"?: string,"name_ciphertext": string,"seat_pool_id": string,"status"?: Database["public"]['Enums']["seat_status"],"token_hash"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "accepted_at"?: string | null,"course_id"?: string,"email_ciphertext"?: string,"email_hash"?: string,"id"?: string,"invited_at"?: string,"name_ciphertext"?: string,"seat_pool_id"?: string,"status"?: Database["public"]['Enums']["seat_status"],"token_hash"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "seat_assignments_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "seat_assignments_seat_pool_id_fkey"
      columns: ["seat_pool_id"]
isOneToOne: false
      referencedRelation: "seat_pools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "seat_assignments_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"seat_pools": {
                  Row: {
                    "access_months": number,"course_id": string,"created_at": string,"hold_until": string,"id": string,"order_id": string,"organisation_id": string,"seats_left": number,"seats_purchased": number
                  }
                  ComputedFields: never
                  Insert: {
                    "access_months": number,"course_id": string,"created_at"?: string,"hold_until": string,"id"?: string,"order_id": string,"organisation_id": string,"seats_left": number,"seats_purchased": number
                  }
                  Update: {
                    "access_months"?: number,"course_id"?: string,"created_at"?: string,"hold_until"?: string,"id"?: string,"order_id"?: string,"organisation_id"?: string,"seats_left"?: number,"seats_purchased"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "seat_pools_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "seat_pools_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "seat_pools_organisation_id_fkey"
      columns: ["organisation_id"]
isOneToOne: false
      referencedRelation: "organisations"
      referencedColumns: ["id"]
    }
                  ]
                },"user_roles": {
                  Row: {
                    "role": Database["public"]['Enums']["user_role"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "role": Database["public"]['Enums']["user_role"],"user_id": string
                  }
                  Update: {
                    "role"?: Database["public"]['Enums']["user_role"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_roles_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"xero_connections": {
                  Row: {
                    "access_expires_at": string | null,"access_token_ciphertext": string | null,"id": number,"pays_tax": boolean,"refresh_locked_until": string | null,"refresh_token_ciphertext": string,"sales_tax_type": string | null,"tax_rates": NonNullable<Json>,"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_expires_at"?: string | null,"access_token_ciphertext"?: string | null,"id"?: number,"pays_tax"?: boolean,"refresh_locked_until"?: string | null,"refresh_token_ciphertext": string,"sales_tax_type"?: string | null,"tax_rates"?: NonNullable<Json>,"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "access_expires_at"?: string | null,"access_token_ciphertext"?: string | null,"id"?: number,"pays_tax"?: boolean,"refresh_locked_until"?: string | null,"refresh_token_ciphertext"?: string,"sales_tax_type"?: string | null,"tax_rates"?: NonNullable<Json>,"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "apply_extension":
{ Args: { "p_actor": string,"p_enrolment": string,"p_expected_end": string,"p_months": number,"p_new_end": string,"p_order": string,"p_source": Database["public"]['Enums']["extension_source"] }; Returns: boolean
                           },
"create_checkout":
{ Args: { "p_cart_items"?: (string)[],"p_lines": Json,"p_paid"?: boolean,"p_payer": string }; Returns: {
              "checkout_id": string,"order_id": string
            }[]
                           },
"crud_run_start":
{ Args: { "p_job": string,"p_run_date": string,"p_stale_seconds": number,"p_trigger": string }; Returns: {
              "attempt": number,"previous_status": string,"run_id": string
            }[]
                           },
"is_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"mark_checkout_paid":
{ Args: { "p_checkout": string,"p_pf_payment_id": string }; Returns: boolean
                           },
"my_org":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"queue_cron_token_ok":
{ Args: { "p_token": string }; Returns: boolean
                           },
"queue_renew":
{ Args: { "p_new_pass": boolean,"p_seconds": number }; Returns: undefined
                           },
"queue_request_rerun":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"queue_try_lock":
{ Args: { "p_seconds": number }; Returns: boolean
                           },
"queue_unlock":
{ Args: { "p_force": boolean }; Returns: boolean
                           },
"rate_limit_hit":
{ Args: { "p_key": string,"p_max": number,"p_window_seconds": number }; Returns: boolean
                           },
"release_seats":
{ Args: { "p_count": number,"p_pool": string }; Returns: undefined
                           },
"reserve_seat":
{ Args: { "p_pool": string }; Returns: boolean
                           },
"xero_try_refresh_lock":
{ Args: { "p_seconds": number }; Returns: boolean
                           }
          }
          Enums: {
            "cart_line_type": "enrolment"|"seats"|"individual_extension"|"org_extension"|"hold_extension"|"download","extension_source": "payfast"|"admin","job_status": "pending"|"complete"|"failed","lms_access": "open"|"revoked","order_status": "pending"|"paid"|"failed","order_type": "individual_enrolment"|"seat_purchase"|"individual_extension"|"org_extension"|"hold_extension"|"manual_payment"|"download_purchase","product_kind": "course"|"download"|"video","refund_status": "requested"|"processing"|"processed"|"declined","revoke_reason": "time_ended"|"completed"|"refunded"|"account_deleted","seat_status": "invited"|"accepted"|"cancelled"|"lapsed","user_role": "admin"|"client"|"student"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "cart_line_type": ["enrolment", "seats", "individual_extension", "org_extension", "hold_extension", "download"],"extension_source": ["payfast", "admin"],"job_status": ["pending", "complete", "failed"],"lms_access": ["open", "revoked"],"order_status": ["pending", "paid", "failed"],"order_type": ["individual_enrolment", "seat_purchase", "individual_extension", "org_extension", "hold_extension", "manual_payment", "download_purchase"],"product_kind": ["course", "download", "video"],"refund_status": ["requested", "processing", "processed", "declined"],"revoke_reason": ["time_ended", "completed", "refunded", "account_deleted"],"seat_status": ["invited", "accepted", "cancelled", "lapsed"],"user_role": ["admin", "client", "student"]
          }
        }
} as const
