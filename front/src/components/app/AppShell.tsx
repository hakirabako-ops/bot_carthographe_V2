"use client";

import * as React from "react";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import Image from "next/image";

import AppBar from "@mui/material/AppBar";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Toolbar from "@mui/material/Toolbar";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import { SHOW_PROGRESSION } from "@/lib/featureFlags";
import { isAdminEmail } from "@/lib/adminConfig";
import { initials } from "@/lib/profileMapping";

import {
  PlusIcon,
  Bars3Icon,
  Cog6ToothIcon,
  QuestionMarkCircleIcon,
  ChartBarIcon,
  ArrowTrendingUpIcon,
  BriefcaseIcon,
  PresentationChartLineIcon,
  ChatBubbleLeftIcon,
  UserCircleIcon,
  ArrowRightOnRectangleIcon,
  EllipsisVerticalIcon,
  TrashIcon,
  ShieldCheckIcon,
} from "@heroicons/react/24/outline";

const LOGO_SRC = "/logo.png";
const DRAWER_WIDTH = 272;
const ICON_SM = { width: 18, height: 18 } as const;

type NavItem = {
  label: string;
  href: string;
  icon: React.ReactNode;
};

const NAV_MAIN: NavItem[] = [
  { label: "Analyse CV",       href: "/chat/analyse-cv",      icon: <ChartBarIcon style={ICON_SM} /> },
  ...(SHOW_PROGRESSION
    ? [{ label: "Progression", href: "/chat/progression", icon: <PresentationChartLineIcon style={ICON_SM} /> }]
    : []),
  { label: "Offres d'emploi",  href: "/chat/offres-emploi",   icon: <BriefcaseIcon style={ICON_SM} /> },
  { label: "Tendances marché", href: "/chat/tendances-marche",icon: <ArrowTrendingUpIcon style={ICON_SM} /> },
];

const NAV_FOOTER: NavItem[] = [
  { label: "Profil",     href: "/chat/profil",     icon: <UserCircleIcon style={ICON_SM} /> },
  { label: "Paramètres", href: "/chat/parametres", icon: <Cog6ToothIcon style={ICON_SM} /> },
  { label: "Aide",       href: "/chat/aide",        icon: <QuestionMarkCircleIcon style={ICON_SM} /> },
];

const ADMIN_NAV_ITEM: NavItem = {
  label: "Admin",
  href: "/chat/admin",
  icon: <ShieldCheckIcon style={ICON_SM} />,
};

function getTitle(pathname: string) {
  const all = [...NAV_MAIN, ...NAV_FOOTER, ADMIN_NAV_ITEM];
  const found = all.find((x) => pathname === x.href || pathname.startsWith(x.href + "/"));
  if (pathname === "/chat" || pathname.startsWith("/chat/c/")) return "ApexAI";
  return found?.label ?? "ApexAI";
}

function NavButton({
  item,
  selected,
  onNavigate,
}: {
  item: NavItem;
  selected: boolean;
  onNavigate?: () => void;
}) {
  return (
    <ListItemButton
      component={NextLink}
      href={item.href}
      selected={selected}
      onClick={onNavigate}
      sx={{
        borderRadius: 2,
        mx: 0.75,
        my: 0.2,
        px: 1.25,
        py: 0.75,
        position: "relative",
        "&.Mui-selected": {
          bgcolor: "rgba(16,163,127,0.12)",
          color: "primary.main",
          "&::before": {
            content: '""',
            position: "absolute",
            left: 0,
            top: "22%",
            bottom: "22%",
            width: 3,
            borderRadius: "0 3px 3px 0",
            background: "#10A37F",
          },
        },
        "&.Mui-selected:hover": { bgcolor: "rgba(16,163,127,0.16)" },
        "&.Mui-selected .MuiListItemIcon-root": { color: "primary.main" },
        "&:hover": { bgcolor: "rgba(255,255,255,0.05)" },
      }}
    >
      <ListItemIcon sx={{ minWidth: 32, color: "inherit", opacity: selected ? 1 : 0.7 }}>
        {item.icon}
      </ListItemIcon>
      <ListItemText
        primary={item.label}
        slotProps={{
          primary: {
            sx: { fontSize: 13.5, fontWeight: selected ? 700 : 500, letterSpacing: 0.1 },
          },
        }}
      />
    </ListItemButton>
  );
}

function SidebarContent(props: { onNavigate?: () => void; isAdmin?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [recents, setRecents] = React.useState<Array<{ id: string; title: string }>>([]);
  const [menuAnchor, setMenuAnchor] = React.useState<{ el: HTMLElement; chatId: string } | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const refreshChats = React.useCallback(() => {
    let alive = true;
    import("@/lib/api")
      .then(async ({ listMyChats }) => {
        try {
          const out = await listMyChats();
          if (!alive) return;
          setRecents(
            (out.chats || []).map((c) => ({
              id: c.id,
              // Les conversations sans titre gardaient leur identifiant technique (« chat_a2b26d08 »)
              title:
                c.title && !/^chat_[0-9a-f]{6,}$/i.test(c.title)
                  ? c.title
                  : `Conversation du ${new Date(c.last_active).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}`,
            }))
          );
        } catch {
          if (!alive) return;
          setRecents([]);
        }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // Charge au montage puis re-charge uniquement quand on crée/change de session
  React.useEffect(() => {
    const cleanup = refreshChats();
    return cleanup;
  }, [refreshChats]);

  // Re-charge quand on navigue vers une nouvelle session chat (création de chat)
  const prevPathRef = React.useRef(pathname);
  React.useEffect(() => {
    const prev = prevPathRef.current;
    prevPathRef.current = pathname;
    // Re-charger seulement si on arrive sur une URL de session chat qu'on n'avait pas avant
    if (pathname.startsWith("/chat/c/") && prev !== pathname) {
      refreshChats();
    }
  }, [pathname, refreshChats]);

  // Re-charge quand un titre de chat vient d'être mis à jour (premier message envoyé)
  React.useEffect(() => {
    const handler = () => refreshChats();
    window.addEventListener("apex:chat-title-updated", handler);
    return () => window.removeEventListener("apex:chat-title-updated", handler);
  }, [refreshChats]);

  async function handleDeleteChat(chatId: string) {
    setMenuAnchor(null);
    if (!window.confirm("Supprimer cette conversation ? Cette action est définitive.")) return;
    setDeletingId(chatId);
    try {
      const { deleteChat } = await import("@/lib/api");
      await deleteChat(chatId);
      setRecents((prev) => prev.filter((c) => c.id !== chatId));
      if (pathname === `/chat/c/${chatId}`) {
        router.push("/chat");
      }
    } catch {
      /* ignore */
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <Box sx={{ height: "100%", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* Header */}
      <Box sx={{ px: 2, py: 1.75, display: "flex", alignItems: "center", gap: 1.25, flexShrink: 0 }}>
        <Box
          sx={{
            width: 28,
            height: 28,
            borderRadius: "8px",
            overflow: "hidden",
            flex: "0 0 auto",
            border: "1px solid rgba(255,255,255,0.12)",
            boxShadow: "0 0 12px rgba(16,163,127,0.15)",
          }}
        >
          <Image src={LOGO_SRC} alt="ApexAI" width={28} height={28} />
        </Box>
        <Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
            ApexAI
          </Typography>
          <Typography variant="caption" sx={{ opacity: 0.5, lineHeight: 1, fontSize: 10.5 }}>
            Career Assistant
          </Typography>
        </Box>
      </Box>

      {/* Nouveau chat */}
      <Box sx={{ px: 1.5, pb: 1.5, flexShrink: 0 }}>
        <Button
          fullWidth
          component={NextLink}
          href="/chat"
          variant="outlined"
          startIcon={<PlusIcon style={{ width: 16, height: 16 }} />}
          sx={{
            justifyContent: "flex-start",
            textTransform: "none",
            fontWeight: 700,
            borderRadius: 2,
            fontSize: 13.5,
            borderColor: "rgba(255,255,255,0.12)",
            color: "#E5E7EB",
            "&:hover": {
              borderColor: "primary.main",
              color: "primary.main",
              bgcolor: "rgba(16,163,127,0.06)",
            },
          }}
        >
          Nouveau chat
        </Button>
      </Box>

      <Divider sx={{ opacity: 0.12, mx: 1.5 }} />

      {/* Navigation principale */}
      <List dense sx={{ px: 0.5, pt: 1, flexShrink: 0 }}>
        {NAV_MAIN.map((item) => {
          const selected = pathname === item.href || pathname.startsWith(item.href + "/");
          return <NavButton key={item.href} item={item} selected={selected} onNavigate={props.onNavigate} />;
        })}
      </List>

      {/* Récents */}
      <Box sx={{ px: 2, pt: 1.5, pb: 0.5, flexShrink: 0 }}>
        <Typography
          variant="caption"
          sx={{ opacity: 0.45, fontWeight: 700, letterSpacing: 0.8, fontSize: 10.5, textTransform: "uppercase" }}
        >
          Récents
        </Typography>
      </Box>
      <List
        dense
        sx={{
          px: 0.5,
          flex: 1,
          overflowY: "auto",
          "&::-webkit-scrollbar": { width: 4 },
          "&::-webkit-scrollbar-thumb": { bgcolor: "rgba(255,255,255,0.08)", borderRadius: 4 },
        }}
      >
        {recents.length === 0 ? (
          <Box sx={{ px: 2, py: 1 }}>
            <Typography variant="caption" sx={{ opacity: 0.35, fontSize: 12 }}>
              Aucun chat pour l'instant
            </Typography>
          </Box>
        ) : (
          recents.slice(0, 12).map((c) => {
            const href = `/chat/c/${c.id}`;
            const selected = pathname === href || pathname.startsWith(href + "/");
            return (
              <Box key={c.id} sx={{ display: "flex", alignItems: "center", mx: 0.75, my: 0.1 }}>
                <ListItemButton
                  component={NextLink}
                  href={href}
                  selected={selected}
                  onClick={props.onNavigate}
                  sx={{
                    borderRadius: 2,
                    py: 0.55,
                    px: 1.25,
                    minWidth: 0,
                    flex: 1,
                    "&.Mui-selected": { bgcolor: "rgba(16,163,127,0.10)", color: "primary.main" },
                    "&:hover": { bgcolor: "rgba(255,255,255,0.05)" },
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 26, opacity: 0.45, color: "inherit" }}>
                    <ChatBubbleLeftIcon style={{ width: 13, height: 13 }} />
                  </ListItemIcon>
                  <ListItemText
                    primary={c.title}
                    slotProps={{
                      primary: {
                        noWrap: true,
                        sx: { fontSize: 12.5, fontWeight: selected ? 700 : 500 },
                      },
                    }}
                  />
                </ListItemButton>
                <IconButton
                  type="button"
                  size="small"
                  aria-label="Options de la conversation"
                  disabled={deletingId === c.id}
                  onClick={(e) => setMenuAnchor({ el: e.currentTarget, chatId: c.id })}
                  sx={{ opacity: 0.45, flexShrink: 0, "&:hover": { opacity: 1 } }}
                >
                  <EllipsisVerticalIcon style={{ width: 15, height: 15 }} />
                </IconButton>
              </Box>
            );
          })
        )}
      </List>

      <Menu
        anchorEl={menuAnchor?.el ?? null}
        open={Boolean(menuAnchor)}
        onClose={() => setMenuAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        <MenuItem
          onClick={() => menuAnchor && handleDeleteChat(menuAnchor.chatId)}
          sx={{ color: "error.main" }}
        >
          <ListItemIcon sx={{ color: "error.main" }}>
            <TrashIcon style={{ width: 16, height: 16 }} />
          </ListItemIcon>
          Supprimer
        </MenuItem>
      </Menu>

      <Divider sx={{ opacity: 0.12, mx: 1.5 }} />

      {/* Footer nav */}
      <List dense sx={{ px: 0.5, py: 1, flexShrink: 0 }}>
        {(props.isAdmin ? [...NAV_FOOTER, ADMIN_NAV_ITEM] : NAV_FOOTER).map((item) => {
          const selected = pathname === item.href || pathname.startsWith(item.href + "/");
          return <NavButton key={item.href} item={item} selected={selected} onNavigate={props.onNavigate} />;
        })}
      </List>
    </Box>
  );
}

export default function AppShell(props: { children: React.ReactNode }) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [accountAnchor, setAccountAnchor] = React.useState<null | HTMLElement>(null);
  const isAdmin = isAdminEmail(email);

  React.useEffect(() => {
    let alive = true;
    import("@/lib/api")
      .then(async ({ getMyProfile, isUnauthorizedError }) => {
        try {
          const out = await getMyProfile();
          if (!alive) return;
          setFullName(out.profile?.full_name || "");
          setEmail(out.profile?.email || "");
        } catch (e) {
          if (!alive) return;
          if (isUnauthorizedError(e)) router.replace("/connexion");
        }
      })
      .catch(() => {
        /* import ou chargement module : ne pas envoyer vers la connexion */
      });
    return () => {
      alive = false;
    };
  }, [router]);

  async function handleLogout() {
    setAccountAnchor(null);
    try {
      const { logout } = await import("@/lib/api");
      await logout();
    } catch {
      /* ignore */
    } finally {
      router.push("/connexion");
    }
  }

  React.useEffect(() => {
    if (isMobile) setOpen(false);
  }, [pathname, isMobile]);

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", bgcolor: "background.default" }}>
      <Box component="nav" sx={{ width: { md: DRAWER_WIDTH }, flexShrink: { md: 0 } }}>
        <Drawer
          variant={isMobile ? "temporary" : "permanent"}
          open={isMobile ? open : true}
          onClose={() => setOpen(false)}
          ModalProps={{ keepMounted: true }}
          sx={{
            "& .MuiDrawer-paper": {
              width: DRAWER_WIDTH,
              boxSizing: "border-box",
              bgcolor: "#080C11",
              color: "#E5E7EB",
              borderRight: "1px solid rgba(255,255,255,0.06)",
            },
          }}
        >
          <SidebarContent onNavigate={() => setOpen(false)} isAdmin={isAdmin} />
        </Drawer>
      </Box>

      <Box sx={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
        <AppBar
          position="sticky"
          elevation={0}
          sx={{
            bgcolor: "background.default",
            color: "text.primary",
            borderBottom: "1px solid",
            borderColor: "divider",
          }}
        >
          <Toolbar sx={{ gap: 1, minHeight: { xs: 56, sm: 60 } }}>
            {isMobile && (
              <IconButton
                type="button"
                edge="start"
                onClick={() => setOpen(true)}
                aria-label="Ouvrir le menu"
                size="small"
              >
                <Bars3Icon style={{ width: 20, height: 20 }} />
              </IconButton>
            )}
            <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1, fontSize: 15 }}>
              {getTitle(pathname)}
            </Typography>

            <Tooltip title="Mon compte">
              <IconButton
                type="button"
                aria-label="Mon compte"
                size="small"
                onClick={(e) => setAccountAnchor(e.currentTarget)}
                sx={{ p: 0 }}
              >
                <Avatar
                  sx={{
                    width: 30,
                    height: 30,
                    bgcolor: "primary.main",
                    fontSize: 13,
                    fontWeight: 800,
                  }}
                >
                  {initials(fullName)}
                </Avatar>
              </IconButton>
            </Tooltip>
            <Menu
              anchorEl={accountAnchor}
              open={Boolean(accountAnchor)}
              onClose={() => setAccountAnchor(null)}
              anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
              transformOrigin={{ vertical: "top", horizontal: "right" }}
            >
              <MenuItem
                onClick={() => {
                  setAccountAnchor(null);
                  router.push("/chat/profil");
                }}
              >
                <ListItemIcon>
                  <UserCircleIcon style={ICON_SM} />
                </ListItemIcon>
                Voir le profil
              </MenuItem>
              <MenuItem onClick={handleLogout}>
                <ListItemIcon>
                  <ArrowRightOnRectangleIcon style={ICON_SM} />
                </ListItemIcon>
                Déconnexion
              </MenuItem>
            </Menu>
          </Toolbar>
        </AppBar>

        <Box
          component="main"
          sx={{ flex: 1, minWidth: 0, px: { xs: 2, sm: 3 }, py: { xs: 2, sm: 3 } }}
        >
          {props.children}
        </Box>
      </Box>
    </Box>
  );
}
