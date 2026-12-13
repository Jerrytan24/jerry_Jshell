const fs = require('fs')

/**
 * electron-builder `msiProjectCreated` hook.
 *
 * By default, electron-builder's WiX template skips `InstallDirDlg` when the
 * user picks Per-User installation (`WixPerUserFolder`), jumping straight from
 * `InstallScopeDlg` to `VerifyReadyDlg`.
 *
 * This hook patches the generated `project.wxs` so that:
 * 1. Both Per-User and Per-Machine installation ALWAYS show `InstallDirDlg`
 *    (with the "Change..." folder picker dialog) so users can choose any
 *    custom installation path (e.g. D:\Tools\JShell).
 * 2. Clicking "Back" on `VerifyReadyDlg` returns to `InstallDirDlg`.
 * 3. `MSIINSTALLPERUSER` is properly updated when toggling between Per-User
 *    and Per-Machine scopes.
 *
 * @param {string} wxsPath Path to the generated WiX project.wxs file
 */
function patchMsiWxsContent(xml) {
  let updated = xml

  // Ensure InstallScopeDlg sets both ALLUSERS and MSIINSTALLPERUSER cleanly
  // and ALWAYS transitions to InstallDirDlg (for both Per-User and Per-Machine).
  const perUserAllUsers =
    '<Publish Dialog="InstallScopeDlg" Control="Next" Property="ALLUSERS" Value="{}" Order="3">WixAppFolder = "WixPerUserFolder"</Publish>'
  const perMachineAllUsers =
    '<Publish Dialog="InstallScopeDlg" Control="Next" Property="ALLUSERS" Value="1" Order="4">WixAppFolder = "WixPerMachineFolder"</Publish>'
  const findRelated =
    '<Publish Dialog="InstallScopeDlg" Control="Next" Event="DoAction" Value="FindRelatedProducts" Order="5">1</Publish>'
  const perUserNext =
    '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="VerifyReadyDlg" Order="6">WixAppFolder = "WixPerUserFolder"</Publish>'
  const perMachineNext =
    '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="InstallDirDlg" Order="7">WixAppFolder = "WixPerMachineFolder"</Publish>'

  if (!updated.includes(perUserNext)) {
    throw new Error(
      '[jshell][msiProjectCreated] Expected InstallScopeDlg per-user transition not found in project.wxs'
    )
  }

  updated = updated
    .replace(
      perUserAllUsers,
      [
        '<Publish Dialog="InstallScopeDlg" Control="Next" Property="ALLUSERS" Value="2" Order="3">WixAppFolder = "WixPerUserFolder"</Publish>',
        '        <Publish Dialog="InstallScopeDlg" Control="Next" Property="MSIINSTALLPERUSER" Value="1" Order="4">WixAppFolder = "WixPerUserFolder"</Publish>'
      ].join('\n')
    )
    .replace(
      perMachineAllUsers,
      [
        '<Publish Dialog="InstallScopeDlg" Control="Next" Property="ALLUSERS" Value="1" Order="5">WixAppFolder = "WixPerMachineFolder"</Publish>',
        '        <Publish Dialog="InstallScopeDlg" Control="Next" Property="MSIINSTALLPERUSER" Value="{}" Order="6">WixAppFolder = "WixPerMachineFolder"</Publish>'
      ].join('\n')
    )
    .replace(
      findRelated,
      '<Publish Dialog="InstallScopeDlg" Control="Next" Event="DoAction" Value="FindRelatedProducts" Order="7">1</Publish>'
    )
    .replace(
      perUserNext,
      '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="InstallDirDlg" Order="8">1</Publish>'
    )
    .replace(perMachineNext, '')

  // WixUI_InstallDir already defines VerifyReadyDlg -> Back -> InstallDirDlg (NOT Installed).
  // Removing electron-builder's override lets Back return cleanly to InstallDirDlg without LGHT0091.
  const verifyBack =
    '<Publish Dialog="VerifyReadyDlg" Control="Back" Event="NewDialog" Value="InstallScopeDlg" Order="2">NOT Installed</Publish>'
  if (updated.includes(verifyBack)) {
    updated = updated.replace(verifyBack, '')
  }

  return updated
}

async function msiProjectCreated(wxsPath) {
  const xml = fs.readFileSync(wxsPath, 'utf8')
  const patched = patchMsiWxsContent(xml)
  fs.writeFileSync(wxsPath, patched, 'utf8')
  console.log('[jshell] Patched WiX project.wxs to always show InstallDirDlg (custom install path).')
}

module.exports = msiProjectCreated
module.exports.patchMsiWxsContent = patchMsiWxsContent
