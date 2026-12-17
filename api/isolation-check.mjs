export default function retiredDiagnostic(_req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.status(404).json({status:"disabled"});
}
