import {dispatchFixedFriendProof} from './index.mjs';
export default function proof(req,res) { return dispatchFixedFriendProof(req,res,'/api/farm/v2/friends/borrow-all-proof'); }
