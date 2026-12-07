/* Stage 1 — Company Setup */
(function () {
  "use strict";
  const A = window.Agency;

  function render(host, ctx) {
    const d = ctx.draft;
    host.innerHTML =
      '<div class="ob-field">' +
        '<label for="ob-company-name">Company Name <span class="ob-req">Required</span></label>' +
        '<input id="ob-company-name" class="ob-input" type="text" maxlength="60" autocomplete="off" placeholder="e.g. Podeus Agency">' +
        '<p class="ob-hint">This becomes your agency\'s official workspace name and labels HQ in the city.</p>' +
      "</div>" +
      '<div class="ob-field">' +
        '<label for="ob-company-desc">What will your company do? <span class="ob-req">Required</span></label>' +
        '<textarea id="ob-company-desc" class="ob-textarea" rows="4" placeholder="e.g. My company specializes in content creation, YouTube automation, social media management, and digital marketing."></textarea>' +
        '<p class="ob-hint">Describe your company\'s purpose, industry, services, and objectives. Stage 2 uses this to recommend matching agents directly from your agency catalog.</p>' +
      "</div>" +
      '<div class="ob-field">' +
        '<label for="ob-user-name">What should we call you? <span class="ob-req">Required</span></label>' +
        '<input id="ob-user-name" class="ob-input" type="text" maxlength="40" autocomplete="off" placeholder="e.g. Wilbert">' +
        '<p class="ob-hint">Your preferred display name used by every agent in the office.</p>' +
      "</div>";

    const inpCo = host.querySelector("#ob-company-name");
    const inpDesc = host.querySelector("#ob-company-desc");
    const inpUser = host.querySelector("#ob-user-name");

    inpCo.value = d.companyName || "";
    inpDesc.value = d.companyDescription || "";
    inpUser.value = d.userName || "";

    inpCo.oninput = () => { d.companyName = inpCo.value; ctx.saveDraft(); };
    inpDesc.oninput = () => { d.companyDescription = inpDesc.value; ctx.saveDraft(); };
    inpUser.oninput = () => { d.userName = inpUser.value; ctx.saveDraft(); };

    [inpCo, inpUser].forEach((el) => {
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          document.getElementById("btn-next").click();
        }
      });
    });
  }

  function validate(ctx) {
    const d = ctx.draft;
    if (!String(d.companyName || "").trim()) return "Please enter your company name.";
    if (!String(d.companyDescription || "").trim()) return "Please describe what your company will do so we can recommend the right workforce.";
    if (!String(d.userName || "").trim()) return "Please enter what the agents should call you.";
    return null;
  }

  A.OnboardingStages.company = { render, validate };
})();
