"use client";

import * as React from "react";
import Box from "@mui/material/Box";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";

export type BarItem = {
  label: string;
  value: number;
  /** Texte affiché à droite (ex. « 15 % »). Par défaut : la valeur. */
  display?: string;
  /** Contenu de l'infobulle au survol. */
  tooltip?: string;
  /** Petit badge après le libellé (ex. « En hausse »). */
  badge?: React.ReactNode;
};

/**
 * Barres horizontales triées, une seule série (magnitude) → une seule teinte, pas de légende.
 * Le libellé et la valeur sont en couleurs de texte ; la barre porte seulement la grandeur.
 * Toute la ligne est la zone de survol (cible plus grande que la marque).
 */
export default function BarList(props: { items: BarItem[]; max?: number; emptyText?: string; ariaLabel: string }) {
  const max = props.max ?? Math.max(1, ...props.items.map((i) => i.value));
  if (!props.items.length) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
        {props.emptyText ?? "Pas encore de données."}
      </Typography>
    );
  }
  return (
    <Box role="list" aria-label={props.ariaLabel} sx={{ display: "flex", flexDirection: "column" }}>
      {props.items.map((it) => (
        <Tooltip key={it.label} title={it.tooltip ?? ""} placement="top" arrow disableHoverListener={!it.tooltip}>
          <Box
            role="listitem"
            tabIndex={it.tooltip ? 0 : -1}
            sx={(t) => ({
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              columnGap: 1.5,
              rowGap: 0.5,
              py: 0.9,
              px: 1,
              mx: -1,
              borderRadius: 1.5,
              outline: "none",
              "&:hover, &:focus-visible": { bgcolor: alpha(t.palette.text.primary, 0.04) },
              "&:hover .bar, &:focus-visible .bar": { bgcolor: t.palette.primary.dark }
            })}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0 }}>
              <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
                {it.label}
              </Typography>
              {it.badge}
            </Box>
            <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums", color: "text.primary" }}>
              {it.display ?? it.value}
            </Typography>
            <Box
              sx={(t) => ({
                gridColumn: "1 / -1",
                height: 8,
                borderRadius: "4px",
                bgcolor: alpha(t.palette.text.primary, 0.06)
              })}
            >
              <Box
                className="bar"
                sx={(t) => ({
                  width: `${Math.max(2, (it.value / max) * 100)}%`,
                  height: "100%",
                  borderRadius: "4px",
                  bgcolor: t.palette.primary.main,
                  transition: "width .4s ease, background-color .15s"
                })}
              />
            </Box>
          </Box>
        </Tooltip>
      ))}
    </Box>
  );
}
