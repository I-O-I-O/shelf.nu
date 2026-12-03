import { useState, type ReactNode } from "react";
import type { InviteStatuses, User } from "@prisma/client";
import { OrganizationRoles } from "@prisma/client";
import { useFetcher } from "react-router";
import {
  PenIcon,
  RefreshIcon,
  UserXIcon,
  VerticalDotsIcon,
} from "~/components/icons/library";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "~/components/shared/dropdown";

import { useControlledDropdownMenu } from "~/hooks/use-controlled-dropdown-menu";
import { useDisabled } from "~/hooks/use-disabled";
import { useUserData } from "~/hooks/use-user-data";
import { useUserRoleHelper } from "~/hooks/user-user-role-helper";
import type { UserFriendlyRoles } from "~/utils/organization-roles";
import { ChangeRoleDialog } from "./change-role-dialog";
import { Button } from "../shared/button";
import { Spinner } from "../shared/spinner";

export function TeamUsersActionsDropdown({
  userId,
  inviteStatus,
  name,
  teamMemberId,
  email,
  isSSO,
  customTrigger,
  role,
  roleEnum,
}: {
  userId: User["id"] | null;
  inviteStatus: InviteStatuses;
  name?: string;
  teamMemberId?: string;
  email: string;
  isSSO: boolean;
  customTrigger?: (disabled: boolean) => ReactNode;
  role: UserFriendlyRoles;
  roleEnum: OrganizationRoles;
}) {
  const fetcher = useFetcher();
  const disabled = useDisabled(fetcher);
  const { ref, open, setOpen } = useControlledDropdownMenu();
  const currentUser = useUserData();
  const isCurrentUser = currentUser?.id === userId;
  const { isOwner } = useUserRoleHelper();

  const [changeRoleOpen, setChangeRoleOpen] = useState(false);

  const hasInvite = !!inviteStatus;

  const isAcceptedUser = Boolean(userId);

  return (isAcceptedUser || hasInvite) &&
    roleEnum !== OrganizationRoles.OWNER ? (
    <>
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => setOpen(open)}
        open={open}
      >
        <DropdownMenuTrigger className="w-full " asChild>
          {customTrigger ? (
            customTrigger(disabled)
          ) : (
            <Button
              type="button"
              variant="tertiary"
              width="full"
              className="border-0 pr-0"
              aria-label="Actions Trigger"
            >
              {disabled ? <Spinner className="size-4" /> : <VerticalDotsIcon />}
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="order w-[180px] rounded-md bg-white p-[6px] text-right"
          asChild
          ref={ref}
        >
          <fetcher.Form
            method="post"
            onSubmit={() => {
              setOpen(false);
            }}
          >
            {/* Only show resend button if the invite is not accepted */}
            {!isAcceptedUser && inviteStatus && inviteStatus !== "ACCEPTED" ? (
              <>
                <input type="hidden" name="name" value={name} />
                <input type="hidden" name="email" value={email} />
                <input type="hidden" name="teamMemberId" value={teamMemberId} />
                <input type="hidden" name="userFriendlyRole" value={role} />
                <Button
                  type="submit"
                  variant="link"
                  className="justify-start px-4 py-3  text-gray-700 hover:bg-slate-100 hover:text-gray-700 focus:bg-slate-100"
                  width="full"
                  name="intent"
                  value="resend"
                  disabled={disabled}
                >
                  <span className="flex items-center gap-2">
                    <RefreshIcon /> Resend invite
                  </span>
                </Button>
                <Button
                  type="submit"
                  variant="link"
                  className="justify-start px-4 py-3  text-gray-700 hover:bg-slate-100 hover:text-gray-700 focus:bg-slate-100"
                  width="full"
                  name="intent"
                  value="cancelInvite"
                  disabled={disabled}
                >
                  <span className="flex items-center gap-2">
                    <UserXIcon /> Cancel invite
                  </span>
                </Button>
              </>
            ) : null}
            {isAcceptedUser ? (
              <>
                {userId ? (
                  <input type="hidden" name="userId" value={userId} />
                ) : null}
                <Button
                  type="button"
                  variant="link"
                  className="justify-start px-4 py-3  text-gray-700 hover:bg-slate-100 hover:text-gray-700 focus:bg-slate-100"
                  width="full"
                  disabled={
                    isCurrentUser
                      ? { reason: "You cannot change your own role" }
                      : isSSO
                      ? {
                          reason:
                            "This user is managed via SSO. Role changes must be made through your identity provider.",
                        }
                      : !isOwner && roleEnum === OrganizationRoles.ADMIN
                      ? {
                          reason:
                            "Only the workspace owner can change a Staff member's role.",
                        }
                      : disabled
                  }
                  onClick={() => {
                    setOpen(false);
                    setChangeRoleOpen(true);
                  }}
                >
                  <span className="flex items-center gap-2">
                    <PenIcon /> Change role
                  </span>
                </Button>
              </>
            ) : null}
          </fetcher.Form>
        </DropdownMenuContent>
      </DropdownMenu>

      {userId ? (
        <ChangeRoleDialog
          userId={userId}
          currentRoleEnum={roleEnum}
          open={changeRoleOpen}
          onOpenChange={setChangeRoleOpen}
        />
      ) : null}
    </>
  ) : null;
}
