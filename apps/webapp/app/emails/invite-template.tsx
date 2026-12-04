import type { InviteWithInviterAndOrg } from "~/modules/invite/types";
import { SERVER_URL } from "~/utils/env";
import { resolveUserDisplayName } from "~/utils/user";
import { renderEmailMessage } from "./message";
import { staffNoteCommunication } from "./reply-policy.server";

interface Props {
  invite: Pick<InviteWithInviterAndOrg, "id" | "inviteeEmail" | "inviter"> & {
    organization: Pick<
      InviteWithInviterAndOrg["organization"],
      "name" | "customEmailFooter"
    >;
  };
  token: string;
  extraMessage?: string | null;
}

export function renderInvitationEmail({ invite, token, extraMessage }: Props) {
  const author = resolveUserDisplayName(invite.inviter);
  const communication = extraMessage
    ? staffNoteCommunication(author, extraMessage)
    : { kind: "automatic" as const };
  return {
    communication,
    ...renderEmailMessage({
      origin: SERVER_URL,
      subject: `Invitation to join ${invite.organization.name}`,
      body: `${author} invites you to join the ${invite.organization.name} workspace. Accept the invitation to set up your account.`,
      footer: invite.organization.customEmailFooter,
      action: {
        label: "Accept the invite",
        url: `${SERVER_URL}/accept-invite/${encodeURIComponent(
          invite.id
        )}?token=${encodeURIComponent(token)}`,
      },
      communication,
    }),
  };
}

export const invitationTemplateString = (props: Props) =>
  renderInvitationEmail(props).html;
