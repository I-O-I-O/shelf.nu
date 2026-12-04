import { Link } from "react-router";

export const meta = () => [{ title: "Student account retention | IOIO Lab" }];

export const loader = () => ({ title: "Student account retention" });

export default function StudentAccountPrivacy() {
  return (
    <section className="mx-auto max-w-lg space-y-4 rounded-lg bg-white p-6 text-gray-900">
      <h1 className="text-xl font-semibold">
        IOIO Lab student account retention
      </h1>
      <p>
        IOIO Lab may remove student accounts after 24 calendar months without
        authenticated activity. Signing in or using the website or companion app
        while signed in counts as activity. For accounts without complete
        historical activity data, the period starts from the latest of account
        creation, verified activity, and the date reliable activity tracking
        began.
      </p>
      <p>
        We email a warning at approximately 23 months of inactivity, at least
        one month before scheduled removal. Sign in and use IOIO Lab before the
        date in the warning to keep the account. Open loans, reservations, and
        custody must be resolved first.
      </p>
      <p>
        Removal releases the email address for future registration. The lab
        retains the records it needs for equipment accountability and removes
        direct identifying details from the retired account record.
      </p>
      <p>
        Annual borrowing approval and access decisions follow separate
        processes.
      </p>
      <Link to="/join" className="text-primary-700 underline">
        Return to registration
      </Link>
    </section>
  );
}
