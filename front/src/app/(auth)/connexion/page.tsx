"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";

import AuthCard from "@/components/auth/AuthCard";
import AppLink from "@/components/AppLink";
import { login, friendlyAuthError } from "@/lib/api";

export default function ConnexionPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  async function handleLogin() {
    setError(null);
    const finalEmail = email;
    const finalPassword = password;
    if (!finalEmail.trim() || !finalPassword.trim()) {
      setError("Merci de remplir tous les champs obligatoires (email et mot de passe).");
      return;
    }
    setLoading(true);
    try {
      await login({ email: finalEmail, password: finalPassword });
      router.push("/chat");
    } catch (err) {
      setError(friendlyAuthError(err, "Erreur de connexion"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCard title="Se connecter" subtitle="Bon retour sur Apex AI.">
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
        <TextField
          label="Email"
          placeholder="nom@exemple.com"
          type="email"
          fullWidth
          slotProps={{ inputLabel: { shrink: true } }}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleLogin()}
        />
        <TextField
          label="Mot de passe"
          type="password"
          fullWidth
          slotProps={{ inputLabel: { shrink: true } }}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleLogin()}
        />

        <Button
          fullWidth
          variant="contained"
          sx={{ mt: 0.5, py: 1.2, textTransform: "none", fontWeight: 700 }}
          disabled={loading}
          onClick={() => handleLogin()}
        >
          {loading ? <CircularProgress size={20} sx={{ color: "inherit" }} /> : "Se connecter"}
        </Button>


        {error ? (
          <Typography variant="body2" sx={{ color: "error.main" }}>
            {error}
          </Typography>
        ) : null}

        <Box sx={{ mt: 1.0, textAlign: "center" }}>
          <Typography variant="body2" color="text.secondary">
            Pas encore de compte ?{" "}
            <AppLink href="/inscription" underline="hover" sx={{ fontWeight: 700 }}>
              Créer un compte
            </AppLink>
          </Typography>
        </Box>
      </Box>
    </AuthCard>
  );
}
