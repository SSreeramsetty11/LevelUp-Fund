// Backend adapter. The website is not connected until a Supabase client is
// configured and this adapter is integrated with the existing UI.
export function createSharedAdmin(client) {
  async function checked(result) {
    const { data, error } = await result;
    if (error) throw error;
    return data;
  }

  async function signIn(email, password, captchaToken) {
    const credentials = { email, password };
    if (captchaToken) credentials.options = { captchaToken };
    await checked(client.auth.signInWithPassword(credentials));
    try {
      const allowed = await checked(client.rpc('levelup_is_admin'));
      if (allowed !== true) throw new Error('This account is not authorized as an administrator.');
    } catch (error) {
      await client.auth.signOut();
      throw error;
    }
  }

  async function signOut() {
    await checked(client.auth.signOut());
  }

  async function submitApplication(application) {
    const row = {
      submission_key: application.id,
      name: application.name,
      email: application.email,
      certification: application.exam,
      career_impact: application.careerImpact,
      practice_score: application.practiceScore,
      practice_score_screenshot: application.practiceScoreScreenshot,
      financial_need_confirmed: application.financialNeedConfirmed === true
    };
    // No returning select: unauthenticated visitors must never read applications.
    await checked(client.from('levelup_applications').insert(row));
  }

  async function listApplications() {
    const rows = await checked(client.from('levelup_applications').select('id,created_at,name,email,certification,career_impact,practice_score,practice_score_screenshot,financial_need_confirmed,status,notes').order('created_at', { ascending: false }));
    return rows.map(row => ({
      id: row.id, name: row.name, email: row.email,
      exam: row.certification, careerImpact: row.career_impact,
      practiceScore: row.practice_score, practiceScoreScreenshot: row.practice_score_screenshot,
      financialNeedConfirmed: row.financial_need_confirmed, status: row.status, notes: row.notes,
      submittedAt: row.created_at
    }));
  }

  async function updateReview(id, review) {
    await checked(client.from('levelup_applications').update({
      status: review.status,
      notes: review.notes
    }).eq('id', id).select('id').single());
  }

  async function deleteApplication(id) {
    await checked(client.from('levelup_applications').delete().eq('id', id).select('id').single());
  }

  async function listSupportRequests() {
    const rows = await checked(client.from('levelup_support_requests').select('id,created_at,updated_at,resolved_at,name,email,category,subject,message,status,admin_notes').order('created_at', { ascending: false }));
    return rows.map(row => ({
      id: row.id, submittedAt: row.created_at, updatedAt: row.updated_at,
      resolvedAt: row.resolved_at, name: row.name, email: row.email,
      category: row.category, subject: row.subject, message: row.message,
      status: row.status, notes: row.admin_notes
    }));
  }

  async function updateSupportRequest(id, review) {
    await checked(client.from('levelup_support_requests').update({
      status: review.status,
      admin_notes: review.notes
    }).eq('id', id).select('id').single());
  }

  async function deleteSupportRequest(id) {
    await checked(client.from('levelup_support_requests').delete().eq('id', id).select('id').single());
  }

  async function listSponsors() {
    const rows = await checked(client.from('levelup_sponsors').select('id,name,website_url,image,created_at').order('created_at'));
    return rows.map(row => ({ id: row.id, name: row.name, url: row.website_url, image: row.image }));
  }

  async function saveSponsor(sponsor) {
    const row = { name: sponsor.name, website_url: sponsor.url || '', image: sponsor.image };
    if (sponsor.id) await checked(client.from('levelup_sponsors').update(row).eq('id', sponsor.id).select('id').single());
    else await checked(client.from('levelup_sponsors').insert(row));
  }

  async function deleteSponsor(id) {
    await checked(client.from('levelup_sponsors').delete().eq('id', id).select('id').single());
  }

  async function listTeam() {
    const rows = await checked(client.from('levelup_team').select('id,name,role,bio,image,created_at').order('created_at'));
    return rows.map(row => ({ id: row.id, name: row.name, role: row.role, bio: row.bio, image: row.image }));
  }

  async function saveTeamMember(member) {
    const row = { name: member.name, role: member.role, bio: member.bio, image: member.image || '' };
    if (member.id) await checked(client.from('levelup_team').update(row).eq('id', member.id).select('id').single());
    else await checked(client.from('levelup_team').insert(row));
  }

  async function deleteTeamMember(id) {
    await checked(client.from('levelup_team').delete().eq('id', id).select('id').single());
  }

  return { signIn, signOut, submitApplication, listApplications, updateReview, deleteApplication, listSupportRequests, updateSupportRequest, deleteSupportRequest, listSponsors, saveSponsor, deleteSponsor, listTeam, saveTeamMember, deleteTeamMember };
}
