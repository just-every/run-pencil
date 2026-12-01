import { admittedResponseSql } from '../payments/admission'
import { releasedSubmission } from './read'

export const approvalResponseVersion = "COALESCE((SELECT MAX(v.number) FROM response_versions v WHERE v.response_id=r.id),1)"
export const currentApproval = `s.response_id=r.id AND s.response_version=${approvalResponseVersion} AND ${releasedSubmission} AND ${admittedResponseSql('r')}`
export const readyApproval = `${currentApproval} AND s.decision IS NULL AND NOT EXISTS(
  SELECT 1 FROM submission_approval_steps other WHERE other.response_id=s.response_id AND other.response_version=s.response_version
  AND (other.decision IN ('rejected','changes_requested') OR (other.stage<s.stage AND other.decision IS NULL)))`
