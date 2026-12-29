-- HOS-3522: enforce cross-row agreement anchors and provider eligibility.
CREATE OR REPLACE FUNCTION enforce_subscription_agreement_shape()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    payer subscription%ROWTYPE;
    visibility varchar;
    method varchar;
BEGIN
    IF NEW.payment_method = 'AGREEMENT' THEN
        SELECT * INTO payer FROM subscription WHERE id = NEW.payer_subscription_id;
        IF NOT FOUND OR payer.class <> 'ACUERDO' OR payer.user_id IS DISTINCT FROM NEW.user_id THEN
            RAISE EXCEPTION 'agreement child requires an ACUERDO payer of the same user';
        END IF;
        SELECT pv.visibility INTO visibility FROM plan_version pv WHERE pv.id = NEW.plan_version_id;
        IF visibility IS DISTINCT FROM 'PRIVATE' THEN
            RAISE EXCEPTION 'agreement child requires a PRIVATE plan version';
        END IF;
    ELSIF NEW.class = 'PRINCIPAL' THEN
        SELECT pv.visibility INTO visibility FROM plan_version pv WHERE pv.id = NEW.plan_version_id;
        IF visibility = 'PRIVATE' THEN
            RAISE EXCEPTION 'non-agreement principal cannot anchor a PRIVATE plan version';
        END IF;
    END IF;
    IF NEW.class = 'ACUERDO' THEN
        SELECT av.payment_method INTO method FROM agreement_version av WHERE av.id = NEW.agreement_version_id;
        IF method IS DISTINCT FROM NEW.payment_method THEN
            RAISE EXCEPTION 'agreement payer method must match its version';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_subscription_agreement_shape
BEFORE INSERT OR UPDATE ON subscription
FOR EACH ROW EXECUTE FUNCTION enforce_subscription_agreement_shape();

CREATE OR REPLACE FUNCTION enforce_agreement_provider_link()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    subject subscription%ROWTYPE;
BEGIN
    SELECT * INTO subject FROM subscription WHERE id = NEW.subscription_id;
    IF subject.payment_method = 'AGREEMENT' OR (subject.class = 'ACUERDO' AND subject.payment_method = 'MANUAL') THEN
        RAISE EXCEPTION 'agreement child and MANUAL payer cannot have a provider link';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_agreement_provider_link
BEFORE INSERT ON provider_link
FOR EACH ROW EXECUTE FUNCTION enforce_agreement_provider_link();
