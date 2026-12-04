import type { LoaderFunctionArgs } from "react-router";
import { Form, Link, redirect } from "react-router";
import { Button } from "~/components/shared/button";
import { appendToMetaTitle } from "~/utils/append-to-meta-title";

export function loader({ context }: LoaderFunctionArgs) {
  if (!context.isAuthenticated) return redirect("/login");
  return { title: "Workspace access unavailable" };
}

export const meta = () => [{ title: appendToMetaTitle("Workspace access") }];

export default function WorkspaceAccessPage() {
  return (
    <div className="space-y-4 text-center text-sm text-gray-600">
      <p>
        You’re signed in, but this account doesn’t have an active IOIO Lab
        workspace assignment. Ask IOIO Lab Staff to check your membership and,
        if needed, send an invitation to your existing email address.
      </p>
      <p>
        If you have equipment to return, contact IOIO Lab Staff to arrange it.
      </p>
      <Link to="/assets" className="font-semibold text-red-700 underline">
        Check workspace access again
      </Link>
      <Form method="post" action="/logout">
        <Button type="submit" variant="secondary">
          Sign out
        </Button>
      </Form>
    </div>
  );
}
