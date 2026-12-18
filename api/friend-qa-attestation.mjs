import {serveFriendQaAttestation} from "../lib/friend-qa-attestation.mjs";

// Vercel binds this function to the exact attestation rewrite before the general API rewrite.
export default function attestation(req,res) { return serveFriendQaAttestation(req,res); }