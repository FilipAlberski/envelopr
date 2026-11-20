import type { UserDto } from "@envelopr/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { LogOut, Settings, Shield } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient } from "@/lib/auth-client";
import { clearPersistedQueryCache } from "@/lib/persist";
import { UserAvatar } from "./user-avatar";

export function useLogout() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await authClient.signOut();
    qc.clear();
    await clearPersistedQueryCache();
    await navigate({ to: "/login" });
  };
}

export function UserMenu({ me }: { me: UserDto }) {
  const { t } = useTranslation();
  const logout = useLogout();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="rounded-full focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={me.name}
      >
        <UserAvatar name={me.name} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <div className="font-medium">{me.name}</div>
          <div className="truncate text-xs text-muted-foreground">{me.email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings">
            <Settings /> {t("nav.settings")}
          </Link>
        </DropdownMenuItem>
        {me.isInstanceAdmin && (
          <DropdownMenuItem asChild>
            <Link to="/admin">
              <Shield /> {t("nav.admin")}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void logout()}>
          <LogOut /> {t("auth.logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
