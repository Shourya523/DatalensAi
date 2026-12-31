"use server";

import { sql } from "drizzle-orm";
import { db } from "@/src/db";
import { enterpriseInquiries } from "@/src/db/schema";
import { getCurrentSessionUserId } from "@/src/lib/security/connections";

let inquirySchemaPromise: Promise<void> | null = null;

async function ensureEnterpriseInquirySchema(): Promise<void> {
  if (!inquirySchemaPromise) {
    inquirySchemaPromise = db
      .execute(
        sql`
          CREATE TABLE IF NOT EXISTS "enterprise_inquiries" (
            "id" text PRIMARY KEY NOT NULL,
            "user_id" text,
            "full_name" text NOT NULL,
            "email" text NOT NULL,
            "company_email" text NOT NULL,
            "enterprise_name" text NOT NULL,
            "team_size" text NOT NULL,
            "database_scope" text NOT NULL,
            "phone_role" text,
            "requirements" text,
            "billing_cycle" text NOT NULL DEFAULT 'yearly',
            "status" text NOT NULL DEFAULT 'new',
            "created_at" timestamp DEFAULT now() NOT NULL
          );
        `
      )
      .then(() => undefined)
      .catch(() => {
        inquirySchemaPromise = null;
      });
  }
  await inquirySchemaPromise;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function submitEnterpriseInquiryAction(input: {
  fullName: string;
  email: string;
  companyEmail: string;
  enterpriseName: string;
  teamSize: string;
  databaseScope: string;
  phoneOrRole?: string;
  requirements?: string;
  billingCycle?: "monthly" | "yearly";
}): Promise<{ success: boolean; inquiryId?: string; error?: string }> {
  try {
    const fullName = input.fullName.trim();
    const email = input.email.trim();
    const companyEmail = input.companyEmail.trim();
    const enterpriseName = input.enterpriseName.trim();
    const teamSize = input.teamSize.trim();
    const databaseScope = input.databaseScope.trim();

    if (!fullName) {
      return { success: false, error: "Please enter your full name." };
    }
    if (!EMAIL_REGEX.test(email)) {
      return { success: false, error: "Please enter a valid contact email." };
    }
    if (!EMAIL_REGEX.test(companyEmail)) {
      return { success: false, error: "Please enter a valid company email." };
    }
    if (!enterpriseName) {
      return { success: false, error: "Please enter your enterprise / organization name." };
    }
    if (!teamSize || !databaseScope) {
      return { success: false, error: "Please select team size and database scope." };
    }

    await ensureEnterpriseInquirySchema();
    const sessionUserId = await getCurrentSessionUserId().catch(() => null);
    const inquiryId = crypto.randomUUID();

    await db.insert(enterpriseInquiries).values({
      id: inquiryId,
      userId: sessionUserId,
      fullName,
      email,
      companyEmail,
      enterpriseName,
      teamSize,
      databaseScope,
      phoneOrRole: input.phoneOrRole?.trim() || null,
      requirements: input.requirements?.trim() || null,
      billingCycle: input.billingCycle === "monthly" ? "monthly" : "yearly",
      status: "new",
    });

    return { success: true, inquiryId };
  } catch (err) {
    console.error("[EnterpriseInquiry] Failed to save inquiry:", err);
    return {
      success: false,
      error: "Could not submit your inquiry right now. Please try again.",
    };
  }
}
