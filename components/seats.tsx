// Cells shared by the Seats tables in the admin, organisation and student portals.

import { Badge } from "./ui";
import { formatDate } from "@/lib/format";

/** What Completion needs from a course row (see UserCourse in lib/commerce.ts). */
type CourseCompletion = { completedAt: string | null; progress: number };

export type LmsStatus = "active" | "inactive" | "unknown";

/** TalentLMS state: active means the learner is active and enrolled on the course in TalentLMS. */
export function LmsBadge({ status }: { status: LmsStatus }) {
  const [tone, label] =
    status === "active" ? (["success", "Active"] as const) : status === "inactive" ? (["neutral", "Inactive"] as const) : (["warning", "Unknown"] as const);
  return (
    <Badge tone={tone}>
      <span className="sr-only">TalentLMS: </span>
      {label}
    </Badge>
  );
}

export function ProgressCell({ percent }: { percent: number | null }) {
  if (percent === null) {
    return (
      <span className="text-ink/75" aria-label="No progress yet">
        —
      </span>
    );
  }
  return (
    <div className="grid justify-items-end gap-1">
      <span className="font-semibold">{percent}%</span>
      <span aria-hidden="true" className="block h-1.5 w-20 overflow-hidden rounded-full bg-mist">
        <span className="block h-full rounded-full bg-blue" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </span>
    </div>
  );
}

/** Kept as a name for seat dates; the shared date format, in South African time. */
export const seatDate = formatDate;

/** A course's completion: completed (with the date), in progress (with the percentage) or not started. */
export function Completion({ course }: { course: CourseCompletion }) {
  if (course.completedAt) {
    return (
      <span className="whitespace-nowrap">
        <Badge tone="success">Completed</Badge> <span className="text-ink/70">{seatDate(course.completedAt)}</span>
      </span>
    );
  }
  if (course.progress > 0) {
    return (
      <span className="whitespace-nowrap">
        <Badge tone="info">In progress</Badge> <span className="text-ink/70">{course.progress}%</span>
      </span>
    );
  }
  return <Badge tone="neutral">Not started</Badge>;
}
