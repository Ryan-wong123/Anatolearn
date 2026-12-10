function requireTeacher(req, res, next) {
    if (!req.user || req.user.role !== "teacher") {
        return res.status(403).json({ message: "Teacher access required" });
    }
    next();
}
function requireStudent(req, res, next) {
    if (!req.user || req.user.role !== "student") {
        return res.status(403).json({ message: "Student access required" });
    }
    next();
}
function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== "admin") {
        return res.status(403).json({ message: "Administrator access required" });
    }
    next();
}
// Administrators manage accounts only (FR-ADM-2): content reads are refused for them with 403.
function refuseAdmin(req, res, next) {
    if (req.user?.role === "admin") {
        return res.status(403).json({ message: "Administrators do not have access to learning content" });
    }
    next();
}
module.exports = { requireTeacher, requireStudent, requireAdmin, refuseAdmin };
