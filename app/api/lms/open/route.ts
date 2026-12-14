import { NextResponse } from "next/server";
import { openCourse } from "@/lib/commerce";
import { appOrigin, viewer } from "@/lib/http";

export async function GET(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  const enrolmentId = new URL(request.url).searchParams.get("enrolment") ?? "";
  try {
    const destination = await openCourse(user, enrolmentId, appOrigin(request));
    return NextResponse.redirect(destination);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Course unavailable";
    return NextResponse.redirect(new URL(`/student?notice=${encodeURIComponent(message)}`, request.url));
  }
}
