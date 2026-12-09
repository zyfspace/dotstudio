import { createClient } from '@supabase/supabase-js';
import { captureRecoveryFromUrl } from './recovery';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://psidgcxnrvrobbdtaghs.supabase.co';
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_n4elEucVzLx47V_xfdR_7A_3IWZEhju';

// Before the client reads and strips a password reset link's hash
captureRecoveryFromUrl();

export const supabase = createClient(supabaseUrl, supabaseKey);
