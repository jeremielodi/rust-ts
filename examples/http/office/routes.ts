// The API routes, mounted on /api behind authenticate.
import express from "express";
import profile, { ProfileController } from "./controllers/profile";
import { requireRole } from "./middleware/auth";

const router = express.Router();
// Editors only, for every route of the API.
router.use(requireRole("editor"));
router.get("/me", profile.show);
router.get("/role", ProfileController.role);
router.get("/admin", requireRole("admin"), ProfileController.role);
// A middleware written in place.
router.get("/greeting", (req, res, next) => {
  req.user!.name = req.user!.name.toUpperCase();
  next();
}, (req, res) => {
  res.send(`Hello, ${req.user!.name}`);
});

export default router;
