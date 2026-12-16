import type { DashboardLocale } from "../../messages.js";
import type { DashboardFetch } from "../active-runs/active-runs-client.boundary.js";
import { ClassInvitationView } from "./class-invitation.js";
import { ManualAccounts } from "./manual-accounts.js";
import { ExternalAccessView } from "./view.js";

/**
 * Every way students can get into the selected class, one block each, in the order a teacher
 * usually tries them: school Google accounts, the class invitation code students create their
 * own accounts with, then accounts the center creates by hand.
 */
export function StudentAccessView({
  fetchRequest,
  locale,
  classId,
  administrator,
}: {
  readonly fetchRequest: DashboardFetch;
  readonly locale: DashboardLocale;
  readonly classId: string | null;
  /** Whether this teacher administers the center and so may create accounts and passwords. */
  readonly administrator: boolean;
}) {
  return (
    <div className="student-access">
      <ExternalAccessView fetchRequest={fetchRequest} locale={locale} classId={classId} />
      <ClassInvitationView fetchRequest={fetchRequest} locale={locale} classId={classId} />
      <ManualAccounts locale={locale} administrator={administrator} />
    </div>
  );
}
